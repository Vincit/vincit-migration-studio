import { describe, expect, it } from 'vitest';
import { toXlsx } from '@mms/file-export';
import {
  autoImportTarget,
  buildFillRequest,
  createStudioState,
  itemsFromFill,
  mergeProposal,
  reduce,
  STAGES,
  STAGE_LABELS,
  stageStatuses,
  applyTemplate,
  decodeWorkspace,
  encodeWorkspace,
  matchTemplate,
  structureStatus,
  tablePlanFromProposal,
  type StudioState,
} from '@mms/studio-model';
import {
  detectDictionaryColumns,
  dictionaryGridFromBytes,
  importFieldDictionary,
  importFieldDictionaryRows,
  mergeDictionary,
} from '@mms/file-import';

const entries = (r: ReturnType<typeof importFieldDictionaryRows>) => (r.ok ? r.value.dictionary.entries : []);

describe('M29 dictionary columns and the richer file', () => {
  it('M29-01 aliases are found', () => {
    const r = detectDictionaryColumns(['Table Name', 'Column', 'Text', 'Data Type', 'Length', 'Decimals', 'Key']);
    expect(r.columns).toEqual({
      table: 'Table Name',
      field: 'Column',
      description: 'Text',
      typeName: 'Data Type',
      userLength: 'Length',
      decimals: 'Decimals',
      key: 'Key',
    });
    expect(r.missing).toEqual([]);
  });

  it('M29-02 the richer file gives description, user-facing length, decimals, type name, key and check table', () => {
    const r = importFieldDictionaryRows([
      ['TABNAME', 'FIELDNAME', 'POSITION', 'KEYFLAG', 'CHECKTABLE', 'INTLEN', 'DATATYPE', 'LENG', 'DECIMALS', 'DDTEXT'],
      ['ANLA', 'ANLN1', '0003', 'X', 'ANLH', '000024', 'CHAR', '000012', '000000', 'Main Asset Number'],
    ]);
    expect(entries(r)[0]).toMatchObject({
      table: 'ANLA',
      field: 'ANLN1',
      description: 'Main Asset Number',
      length: 12,
      decimals: 0,
      typeName: 'CHAR',
      isKey: true,
      checkTable: 'ANLH',
    });
  });

  it('M29-03 with only the internal length that one is used and there is no description', () => {
    const r = importFieldDictionaryRows([
      ['TABNAME', 'FIELDNAME', 'INTLEN'],
      ['ANLA', 'ANLN1', '000024'],
    ]);
    const e = entries(r)[0]!;
    expect(e.length).toBe(24);
    expect(e.description).toBeUndefined();
  });

  it('M29-04 include placeholders and blank rows add no entry', () => {
    const r = importFieldDictionaryRows([
      ['TABNAME', 'FIELDNAME'],
      ['ANLA', '.INCLUDE'],
      ['', ''],
      ['ANLA', 'BUKRS'],
    ]);
    expect(entries(r).map((e) => e.field)).toEqual(['BUKRS']);
  });

  it('M29-05 two columns are enough', () => {
    const r = importFieldDictionaryRows([['Table', 'Field'], ['T001', 'BUKRS']]);
    expect(entries(r)).toHaveLength(1);
    expect(entries(r)[0]).toMatchObject({ table: 'T001', field: 'BUKRS' });
  });

  it('M29-06 no Table column is refused', () => {
    const r = importFieldDictionaryRows([['Foo', 'Bar'], ['1', '2']]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues[0]!.code).toBe('DICT_COLUMN_MISSING');
  });

  it('M29-07 the old text import gives the same length as before', () => {
    const r = importFieldDictionary('TABNAME,FIELDNAME,INTLEN\nANLA,ANLN1,000024\n');
    expect(r.ok && r.value.dictionary.entries[0]!.length).toBe(24);
  });
});

const xlsx = (sheets: Parameters<typeof toXlsx>[0]): Uint8Array => {
  const r = toXlsx(sheets);
  if (!r.ok) throw new Error('xlsx');
  return r.value.bytes;
};
const text = (s: string): Uint8Array => new TextEncoder().encode(s);

describe('M29 reading a structure file', () => {
  it('M29-08 the xlsx sheet with a Table and a Field header is chosen, even with a title row above it', () => {
    const bytes = xlsx([
      { name: 'Notes', header: ['Read me'], rows: [['nothing here']] },
      {
        name: 'Structure',
        header: ['Structure export', ''],
        rows: [['TABNAME', 'FIELDNAME'], ['ANLA', 'BUKRS'], ['ANLA', 'ANLN1']],
      },
    ]);
    const r = dictionaryGridFromBytes('s.xlsx', bytes);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.sheet).toBe('Structure');
      expect(r.value.rows[0]).toEqual(['TABNAME', 'FIELDNAME']);
      expect(r.value.rows).toHaveLength(3);
    }
  });

  it('M29-09 a csv gives the same kind of rows', () => {
    const r = dictionaryGridFromBytes('s.csv', text('Table,Field,Description\nANLA,BUKRS,Company Code\n'));
    expect(r.ok && r.value.rows).toEqual([['Table', 'Field', 'Description'], ['ANLA', 'BUKRS', 'Company Code']]);
  });

  it('M29-10 a file with no Table and Field headers is refused and names what it found', () => {
    const r = dictionaryGridFromBytes('s.csv', text('Foo,Bar\n1,2\n'));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues[0]!.message).toContain('Foo, Bar');
    const x = dictionaryGridFromBytes('s.xlsx', xlsx([{ name: 'A', header: ['Foo', 'Bar'], rows: [['1', '2']] }]));
    expect(x.ok).toBe(false);
    if (!x.ok) expect(x.issues[0]!.message).toContain('Foo, Bar');
  });

  it('M29-11 another file type is refused and says which are supported', () => {
    const r = dictionaryGridFromBytes('s.txt', text('a'));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues[0]!.message).toMatch(/\.xlsx.*\.csv/);
  });
});

const AT = '2026-11-25T10:00:00.000Z';
const dict = (...tables: string[]) => ({
  entries: tables.map((table, i) => ({ table, field: 'F', position: i, isKey: false, mandatory: false, datatype: 'string' as const })),
});

function suggestions(finalize: boolean): StudioState {
  const t = autoImportTarget(
    { name: 't.csv', content: 'Structure,Field,Type,Length,Importance,Key\nGeneral,BUKRS,Text,4,mandatory,X\nGeneral,ANLN1,Text,12,mandatory,X' },
    'Fixed Asset',
  );
  if (!t.ok) throw new Error('target');
  let s = reduce(createStudioState({ id: 'p', name: 'A', businessEntity: 'Fixed Asset', at: AT }), {
    type: 'targetLoaded',
    target: t.value.target,
    at: AT,
  });
  const r = buildFillRequest(s.project, { entity: 'Fixed Asset', system: 'SAP' })!;
  const read = itemsFromFill(
    {
      rows: r.fieldList.map((row, i) => ({
        id: row.id,
        kind: 'direct' as const,
        sources: [{ table: i === 0 ? 'T001' : 'ANLA', field: row.field }],
        confidence: 'high' as const,
        comments: 'x',
      })),
      tables: [],
    },
    r,
  );
  if (!read.ok) throw new Error('answer');
  const proposal = mergeProposal(undefined, read.items, AT);
  s = reduce(s, { type: 'proposalSet', proposal });
  s = reduce(s, { type: 'tablePlanSet', plan: tablePlanFromProposal(proposal, new Map(), AT) });
  return finalize ? reduce(s, { type: 'suggestionsFinalized', at: AT }) : s;
}

describe('M29 structure status', () => {
  it('M29-12 needed tables split into received and missing, ignoring case', () => {
    const s = suggestions(true);
    const r = structureStatus(s.tablePlan, dict('anla'));
    expect(r.needed.sort()).toEqual(['ANLA', 'T001']);
    expect(r.received).toEqual(['ANLA']);
    expect(r.missing).toEqual(['T001']);
  });

  it('M29-13 a table in the file that nobody needs is in neither list', () => {
    const r = structureStatus(suggestions(true).tablePlan, dict('MARA'));
    expect(r.received).toEqual([]);
    expect(r.needed.concat(r.received, r.missing)).not.toContain('MARA');
  });

  it('M29-14 the stage status follows finalize and what has been received', () => {
    expect(stageStatuses(suggestions(false)).structure).toEqual({ state: 'notStarted', summary: 'Finalize the suggestions first' });
    const fin = suggestions(true);
    expect(stageStatuses(fin).structure).toEqual({ state: 'attention', summary: 'Received 0 of 2 tables' });
    const some = reduce(fin, { type: 'dictionaryLoaded', dictionary: dict('ANLA'), diagnostics: [], at: AT });
    expect(stageStatuses(some).structure).toEqual({ state: 'attention', summary: 'Received 1 of 2 tables' });
    const all = reduce(fin, { type: 'dictionaryLoaded', dictionary: dict('ANLA', 'T001'), diagnostics: [], at: AT });
    expect(stageStatuses(all).structure).toEqual({ state: 'complete', summary: '2 tables received' });
  });

  it('M29-15 the stage sits between Source suggestions and Sources', () => {
    expect([...STAGES]).toEqual(['target', 'tables', 'structure', 'sources', 'map', 'test', 'ready']);
    expect(STAGE_LABELS.structure).toBe('Source structure');
  });
});

describe('M29 templates and files nobody recognises', () => {
  it('M29-16 a template is picked by the headers, ignoring case, and none when they do not fit', () => {
    const templates = [
      { name: 'mine', columns: { table: 'Tbl', field: 'Fld', description: 'Txt' } },
      { name: 'other', columns: { table: 'T', field: 'F' } },
    ];
    expect(matchTemplate(['tbl', 'FLD', 'txt'], templates)?.name).toBe('mine');
    expect(matchTemplate(['Foo', 'Bar'], templates)).toBeUndefined();
    expect(matchTemplate(['Tbl', 'Other'], templates)).toBeUndefined();
  });

  it('M29-17 lenient reading still returns the grid when no header is recognised', () => {
    const c = dictionaryGridFromBytes('s.csv', text('Tbl,Fld\nCEPC,PRCTR\n'), { lenient: true });
    expect(c.ok && c.value.rows).toEqual([['Tbl', 'Fld'], ['CEPC', 'PRCTR']]);
    const x = dictionaryGridFromBytes('s.xlsx', xlsx([{ name: 'A', header: ['Tbl', 'Fld'], rows: [['CEPC', 'PRCTR']] }]), { lenient: true });
    expect(x.ok && x.value.rows).toEqual([['Tbl', 'Fld'], ['CEPC', 'PRCTR']]);
    expect(dictionaryGridFromBytes('s.csv', text('Tbl,Fld\nCEPC,PRCTR\n')).ok).toBe(false);
  });
});

describe('M29 review fixes', () => {
  it('M29-18 a project with a rich structure saves and opens again (review #1)', () => {
    const r = importFieldDictionaryRows([
      ['TABNAME', 'FIELDNAME', 'DATATYPE', 'LENG', 'DECIMALS', 'DDTEXT'],
      ['ANLA', 'ANLN1', 'CHAR', '000012', '000000', 'Main Asset Number'],
    ]);
    if (!r.ok) throw new Error('dict');
    const s = createStudioState({ id: 'p', name: 'A', businessEntity: 'x', at: AT });
    const text = encodeWorkspace({ project: s.project, snapshots: [], dictionary: r.value.dictionary, savedAt: AT });
    const back = decodeWorkspace(text);
    expect(back.ok && back.value.dictionary?.entries[0]).toMatchObject({ description: 'Main Asset Number', decimals: 0, typeName: 'CHAR', length: 12 });
  });

  it('M29-19 a second file replaces only the tables it contains (review #2)', () => {
    const a = importFieldDictionaryRows([['Table', 'Field'], ['CEPC', 'PRCTR'], ['CEPC', 'DATAB']]);
    const b = importFieldDictionaryRows([['Table', 'Field'], ['CEPC_BUKRS', 'BUKRS'], ['cepc', 'KOKRS']]);
    if (!a.ok || !b.ok) throw new Error('dict');
    const m = mergeDictionary(a.value.dictionary, b.value.dictionary);
    expect(m.entries.map((e) => `${e.table}.${e.field}`).sort()).toEqual(['CEPC_BUKRS.BUKRS', 'cepc.KOKRS']);
    const c = importFieldDictionaryRows([['Table', 'Field'], ['T001', 'BUKRS']]);
    if (!c.ok) throw new Error('dict');
    expect(mergeDictionary(a.value.dictionary, c.value.dictionary).entries).toHaveLength(3);
    expect(mergeDictionary(undefined, c.value.dictionary).entries).toHaveLength(1);
  });

  it('M29-20 an explicit length column wins over the default user-facing one (review #6)', () => {
    const r = importFieldDictionary('TABNAME,FIELDNAME,MYLEN,LENG\nA,F,30,10', { columns: { length: 'MYLEN' } });
    expect(r.ok && r.value.dictionary.entries[0]!.length).toBe(30);
  });

  it('M29-21 a template only supplies the roles whose header is in the file (review #7)', () => {
    const t = { name: 'mine', columns: { table: 'Tbl', field: 'Fld', description: 'Kurztext' } };
    expect(applyTemplate(['Tbl', 'Fld', 'Description'], t)).toEqual({ table: 'Tbl', field: 'Fld' });
  });

  it('M29-22 lenient reading offers the real header row under a title row (review #4)', () => {
    const bytes = xlsx([{ name: 'S', header: ['Export of structures', ''], rows: [['Tabelle', 'Feldname'], ['CEPC', 'PRCTR']] }]);
    const r = dictionaryGridFromBytes('s.xlsx', bytes, { lenient: true });
    expect(r.ok && r.value.rows).toEqual([['Tabelle', 'Feldname'], ['CEPC', 'PRCTR']]);
  });

  it('M29-23 blank cells are not read as zero (review #10)', () => {
    const r = importFieldDictionaryRows([['TABNAME', 'FIELDNAME', 'POSITION', 'INTLEN'], ['A', 'F1', '', ''], ['A', 'F2', '', '']]);
    const e = entries(r);
    expect(e.map((x) => x.position)).toEqual([1, 2]);
    expect(e[0]!.length).toBeUndefined();
  });

  it('M29-24 header names are trimmed (review #13)', () => {
    const r = dictionaryGridFromBytes('s.csv', text('Table , Field \nA,F\n'));
    expect(r.ok && r.value.rows[0]).toEqual(['Table', 'Field']);
  });
});
