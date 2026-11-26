import { describe, expect, it } from 'vitest';
import { importFieldDictionaryRows, type FieldDictionary } from '@mms/file-import';
import {
  autoImportTarget,
  buildFillRequest,
  createStudioState,
  itemsFromFill,
  mergeProposal,
  reduce,
  stageStatuses,
  STAGES,
  STAGE_LABELS,
  tablePlanFromProposal,
  type StudioState,
} from '@mms/studio-model';

const AT = '2026-11-26T10:00:00.000Z';
const TARGET = 'Structure,Field,Type,Length,Importance,Key\nGeneral,ANLN1,Text,12,mandatory,X';

const dict = (rows: string[][]): FieldDictionary => {
  const r = importFieldDictionaryRows([['Table', 'Field', 'Position', 'Key', 'Length', 'Description'], ...rows]);
  if (!r.ok) throw new Error('dict');
  return r.value.dictionary;
};

/** Finalized suggestions plus a received structure, so the structure-built tables exist without rows. */
function structured(): StudioState {
  const t = autoImportTarget({ name: 't.csv', content: TARGET }, 'Fixed Asset');
  if (!t.ok) throw new Error('target');
  let s = reduce(createStudioState({ id: 'p', name: 'A', businessEntity: 'Fixed Asset', at: AT }), {
    type: 'targetLoaded',
    target: t.value.target,
    at: AT,
  });
  const r = buildFillRequest(s.project, { entity: 'Fixed Asset', system: 'SAP' })!;
  const read = itemsFromFill(
    {
      rows: r.fieldList.map((row) => ({
        id: row.id,
        kind: 'direct' as const,
        sources: [{ table: 'ANLA', field: 'ANLN1' }],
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
  s = reduce(s, { type: 'suggestionsFinalized', at: AT });
  return reduce(s, {
    type: 'dictionaryLoaded',
    dictionary: dict([['ANLA', 'ANLN1', '1', 'X', '12', 'Main Asset Number']]),
    diagnostics: [],
    at: AT,
  });
}

describe('M32 Map comes before Source files', () => {
  it('M32-01 the stage order puts Map before the source files, and the label says files', () => {
    expect([...STAGES]).toEqual(['target', 'tables', 'structure', 'map', 'sources', 'test', 'ready']);
    expect(STAGE_LABELS.sources).toBe('Source files');
  });

  it('M32-02 structure-built tables without data are not an alarm before anything is mapped', () => {
    const s = reduce(structured(), { type: 'structureApplied', at: AT });
    expect(s.project.sourceDefinitions.flatMap((x) => x.datasets)).toHaveLength(1);
    expect(stageStatuses(s).sources).toEqual({ state: 'notStarted', summary: 'Waiting for the mapping' });
  });

  it('M32-03 once a field is mapped, the missing data asks for files', () => {
    const s = reduce(structured(), { type: 'structureApplied', at: AT });
    const mapped = reduce(s, { type: 'mappingGenerated', at: AT });
    const st = stageStatuses(mapped).sources;
    expect(st.state).toBe('attention');
    expect(st.summary).toBe('1 dataset, data not loaded');
  });
});

import { alignToDataset } from '@mms/studio-model';
import type { SourceDataset } from '@mms/mapping-core';

const ds = (fields: [string, string, string?][]): SourceDataset =>
  ({
    id: 'ds-struct-ANLA',
    name: 'ANLA',
    fields: fields.map(([id, displayName, technicalName]) => ({ id, displayName, technicalName })),
  }) as unknown as SourceDataset;
const inc = (cols: string[], rows: (string | null)[][]) => ({
  fields: cols.map((c, i) => ({ id: `i${i}`, displayName: c })),
  rows,
});
const ANLA = ds([
  ['f1', 'Company Code', 'BUKRS'],
  ['f2', 'Asset', 'ANLN1'],
]);

describe('M32 align by column name', () => {
  it('M32-04 reversed column order gives rows in the structure order', () => {
    const r = alignToDataset(ANLA, inc(['ANLN1', 'BUKRS'], [['100', '1000']]));
    expect(r.ok && r.rows).toEqual([['1000', '100']]);
  });

  it('M32-05 display names, case, spaces and underscores are ignored', () => {
    const r = alignToDataset(ANLA, inc(['company_code', 'ASSET'], [['1000', '100']]));
    expect(r.ok && r.rows).toEqual([['1000', '100']]);
    expect(r.report.missing).toEqual([]);
  });

  it('M32-06 a missing column gives null cells and is listed', () => {
    const r = alignToDataset(ANLA, inc(['BUKRS'], [['1000']]));
    expect(r.ok && r.rows).toEqual([['1000', null]]);
    expect(r.report.missing).toEqual(['ANLN1']);
  });

  it('M32-07 an extra column is listed and not in the rows', () => {
    const r = alignToDataset(ANLA, inc(['BUKRS', 'ANLN1', 'ZZ'], [['1000', '100', 'x']]));
    expect(r.ok && r.rows).toEqual([['1000', '100']]);
    expect(r.report.extra).toEqual(['ZZ']);
  });

  it('M32-08 no matching column refuses', () => {
    const r = alignToDataset(ANLA, inc(['FOO', 'BAR'], [['1', '2']]));
    expect(r.ok).toBe(false);
    expect(r.report.extra).toEqual(['FOO', 'BAR']);
  });

  it('M32-09 two columns for one field: the first wins, the second is extra', () => {
    const r = alignToDataset(ANLA, inc(['BUKRS', 'Company Code', 'ANLN1'], [['1000', '2000', '100']]));
    expect(r.ok && r.rows).toEqual([['1000', '100']]);
    expect(r.report.extra).toEqual(['Company Code']);
  });

  it('M32-10 an override assigns a column to a field by hand', () => {
    const r = alignToDataset(ANLA, inc(['BUKRS', 'AssetNo'], [['1000', '100']]), { i1: 'f2' });
    expect(r.ok && r.rows).toEqual([['1000', '100']]);
    expect(r.report.matched).toContainEqual({ field: 'ANLN1', column: 'AssetNo' });
  });
});

import { importCsv, sourceFromDictionary } from '@mms/file-import';

const csv = (fileName: string, text: string) => {
  const r = importCsv(text, { fileName });
  if (!r.ok) throw new Error('csv');
  return r.value;
};
const withTables = (): StudioState => reduce(structured(), { type: 'structureApplied', at: AT });
const datasetCount = (s: StudioState) => s.project.sourceDefinitions.flatMap((x) => x.datasets).length;

describe('M32 attach files to structure-built tables', () => {
  it('M32-11 a file named like a table attaches to it and adds no table', () => {
    const s = withTables();
    const after = reduce(s, { type: 'filesAttached', imported: csv('S4H_ANLA_20261105.csv', 'ANLN1\n100\n200\n'), at: AT });
    expect(datasetCount(after)).toBe(datasetCount(s));
    expect(after.data['ds-struct-ANLA']).toEqual({ datasetId: 'ds-struct-ANLA', fieldIds: ['f-struct-ANLA-ANLN1'], rows: [['100'], ['200']] });
  });

  it('M32-12 a file that matches no table attaches nothing and says so', () => {
    const s = withTables();
    const after = reduce(s, { type: 'filesAttached', imported: csv('MARA.csv', 'A\n1\n'), at: AT });
    expect(after.data).toEqual(s.data);
    expect(after.unmatched[0]).toMatchObject({ name: 'MARA' });
  });

  it('M32-13 an assignment attaches the file to the chosen table', () => {
    const s = reduce(withTables(), { type: 'filesAttached', imported: csv('MARA.csv', 'ANLN1\n7\n'), at: AT });
    const after = reduce(s, { type: 'fileAssigned', key: s.unmatched[0]!.key, datasetId: 'ds-struct-ANLA', at: AT });
    expect(after.data['ds-struct-ANLA']!.rows).toEqual([['7']]);
  });

  it('M32-14 attaching again replaces the rows of that table', () => {
    const one = reduce(withTables(), { type: 'filesAttached', imported: csv('ANLA.csv', 'ANLN1\n1\n'), at: AT });
    const two = reduce(one, { type: 'filesAttached', imported: csv('ANLA.csv', 'ANLN1\n2\n3\n'), at: AT });
    expect(two.data['ds-struct-ANLA']!.rows).toEqual([['2'], ['3']]);
  });

  it('M32-15 extra columns are listed, and a file with no matching column is refused and kept', () => {
    const s = withTables();
    const some = reduce(s, { type: 'filesAttached', imported: csv('ANLA.csv', 'ANLN1,ZZ\n1,x\n'), at: AT });
    expect(some.attached['ds-struct-ANLA']).toBeDefined();
    const refused = reduce(s, { type: 'filesAttached', imported: csv('ANLA.csv', 'FOO\n1\n'), at: AT });
    expect(refused.data).toEqual(s.data);
    expect(refused.unmatched[0]!.reason).toContain('no column');
  });

  it('M32-16 rebuilding the structure keeps the rows of a table that stays, aligned to its fields', () => {
    const attached = reduce(withTables(), { type: 'filesAttached', imported: csv('ANLA.csv', 'ANLN1\n100\n'), at: AT });
    const grown = reduce(attached, {
      type: 'dictionaryLoaded',
      dictionary: dict([
        ['ANLA', 'BUKRS', '1', '', '4', 'Company Code'],
        ['ANLA', 'ANLN1', '2', 'X', '12', 'Main Asset Number'],
      ]),
      diagnostics: [],
      at: AT,
    });
    const rebuilt = reduce(grown, { type: 'structureApplied', at: AT, force: true });
    const d = rebuilt.data['ds-struct-ANLA']!;
    const ids = rebuilt.project.sourceDefinitions.flatMap((x) => x.datasets).find((x) => x.id === 'ds-struct-ANLA')!.fields.map((f) => f.id);
    expect(d.fieldIds).toEqual(ids);
    expect(d.rows).toEqual([[null, '100']]);
  });

  it('M32-17 the run is marked out of date', () => {
    const s = { ...withTables(), lastRun: {} as unknown as NonNullable<StudioState['lastRun']> };
    expect(reduce(s, { type: 'filesAttached', imported: csv('ANLA.csv', 'ANLN1\n1\n'), at: AT }).runStale).toBe(true);
  });
});

describe('M32 review fixes', () => {
  const two = (): StudioState => {
    const t = autoImportTarget({ name: 't.csv', content: 'Structure,Field,Type,Length,Importance,Key\nGeneral,A,Text,4,mandatory,X' }, 'X');
    if (!t.ok) throw new Error('t');
    let s = reduce(createStudioState({ id: 'p', name: 'A', businessEntity: 'X', at: AT }), { type: 'targetLoaded', target: t.value.target, at: AT });
    s = reduce(s, { type: 'sourceAdded', imported: sourceFromDictionary(dict([['T1', 'A', '1', '', '', ''], ['T1', 'B', '2', '', '', ''], ['T2', 'A', '1', '', '', '']])), at: AT });
    return s;
  };

  it('M32-18 an exact name wins over a normalized one, so look-alike columns are not swapped', () => {
    const d = ds([['f1', 'COMP_CODE', 'COMP_CODE'], ['f2', 'COMPCODE', 'COMPCODE']]);
    const r = alignToDataset(d, inc(['COMPCODE', 'COMP_CODE'], [['b', 'a']]));
    expect(r.ok && r.rows).toEqual([['a', 'b']]);
  });

  it('M32-19 duplicate headers: the report names the extra column by id', () => {
    const r = alignToDataset(ANLA, inc(['BUKRS', 'BUKRS'], [['1', '2']]));
    expect(r.report.extraColumns).toEqual([{ id: 'i1', name: 'BUKRS' }]);
  });

  it('M32-20 a file that matches nothing is kept with its reason, not lost', () => {
    const imp = csv('MARA.csv', 'A\n1\n');
    const s = reduce(two(), { type: 'filesAttached', imported: imp, at: AT });
    expect(s.unmatched).toHaveLength(1);
    expect(s.unmatched[0]).toMatchObject({ name: 'MARA' });
    // the same file again does not add a second entry
    expect(reduce(s, { type: 'filesAttached', imported: imp, at: AT }).unmatched).toHaveLength(1);
  });

  it('M32-21 assigning a file attaches it and removes it from the list; the report is kept', () => {
    const s0 = reduce(two(), { type: 'filesAttached', imported: csv('MARA.csv', 'A,B\n1,2\n'), at: AT });
    const s = reduce(s0, { type: 'fileAssigned', key: s0.unmatched[0]!.key, datasetId: 'ds-struct-T1', at: AT });
    expect(s.unmatched).toHaveLength(0);
    expect(s.data['ds-struct-T1']!.rows).toEqual([['1', '2']]);
    expect(s.attached['ds-struct-T1']).toBeDefined();
  });

  it('M32-22 a manual column fix changes that table only and survives a later fix elsewhere', () => {
    let s = reduce(two(), { type: 'filesAttached', imported: csv('T1.csv', 'A,Other\n1,2\n'), at: AT });
    s = reduce(s, { type: 'filesAttached', imported: csv('T2.csv', 'A\n9\n'), at: AT });
    const col = s.attached['ds-struct-T1']!.imported.source.datasets[0]!.fields[1]!.id;
    s = reduce(s, { type: 'columnFixed', datasetId: 'ds-struct-T1', columnId: col, fieldId: 'f-struct-T1-B', at: AT });
    expect(s.data['ds-struct-T1']!.rows).toEqual([['1', '2']]);
    expect(s.data['ds-struct-T2']!.rows).toEqual([['9']]);
    const undone = reduce(s, { type: 'columnFixed', datasetId: 'ds-struct-T1', columnId: col, fieldId: '', at: AT });
    expect(undone.data['ds-struct-T1']!.rows).toEqual([['1', null]]);
  });

  it('M32-23 adding an unmatched sheet as its own table never adds a table for a sheet that matches', () => {
    const imp = csv('Notes.csv', 'X\n1\n');
    let s = reduce(two(), { type: 'filesAttached', imported: imp, at: AT });
    s = reduce(s, { type: 'unmatchedAdded', key: s.unmatched[0]!.key, at: AT });
    expect(s.unmatched).toHaveLength(0);
    expect(s.project.sourceDefinitions.flatMap((x) => x.datasets).filter((d) => d.name === 'Notes')).toHaveLength(1);
  });

  it('M32-24 reopening: rowsAttached on a project with structure tables attaches by name', () => {
    const s = reduce(two(), { type: 'rowsAttached', imported: csv('T1.csv', 'B,A\n2,1\n'), at: AT });
    expect(s.data['ds-struct-T1']!.rows).toEqual([['1', '2']]);
  });

  it('M32-25 a rebuilt structure re-reads the attached file, so a column that was extra now fills', () => {
    let s = reduce(two(), { type: 'filesAttached', imported: csv('T2.csv', 'A,NEWF\n9,8\n'), at: AT });
    expect(s.data['ds-struct-T2']!.rows).toEqual([['9']]);
    s = reduce(s, { type: 'sourceAdded', imported: sourceFromDictionary(dict([['T1', 'A', '1', '', '', ''], ['T1', 'B', '2', '', '', ''], ['T2', 'A', '1', '', '', ''], ['T2', 'NEWF', '2', '', '', '']])), at: AT });
    expect(s.data['ds-struct-T2']!.rows).toEqual([['9', '8']]);
  });

  it('M32-26 data-first projects keep the data-not-loaded alarm', () => {
    const imp = csv('T.csv', 'A\n1\n');
    const s = reduce(createStudioState({ id: 'p', name: 'A', businessEntity: 'X', at: AT }), { type: 'sourceAdded', imported: { ...imp, rows: [] }, at: AT });
    expect(stageStatuses(s).sources.state).toBe('attention');
  });
});
