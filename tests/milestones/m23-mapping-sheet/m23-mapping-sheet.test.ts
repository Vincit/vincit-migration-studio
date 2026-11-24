import { describe, expect, it } from 'vitest';
import { toXlsx } from '@mms/file-export';
import { importCsv, importXlsx } from '@mms/file-import';
import {
  MAPPING_SHEET_COLUMNS,
  autoImportTarget,
  createStudioState,
  mappingSheetLines,
  mappingSheetRows,
  proposalFromSheetRows,
  reduce,
  scoreProposal,
  type Proposal,
  type StudioState,
} from '@mms/studio-model';

const AT = '2026-11-24T10:00:00.000Z';
const TARGET = [
  'Structure,Field,Type,Length,Importance,Key',
  'Profit Center,Profit Center,Text,10,mandatory,X',
  'Profit Center,Region,Text,,,',
  'Profit Center,Language,Text,,,',
  'Company Codes,Company Code,Text,4,mandatory,X',
].join('\n');

function start(): StudioState {
  const cepc = importCsv('Profit Center,Country\nP100,FI\n', { fileName: 'CEPC.csv' });
  const bukrs = importCsv('Profit Center,Company Code\nP100,FI01\n', { fileName: 'CEPC_BUKRS.csv' });
  const t = autoImportTarget({ name: 'target.csv', content: TARGET }, 'Profit Center');
  if (!cepc.ok || !bukrs.ok || !t.ok) throw new Error('setup');
  let s = createStudioState({ id: 'p', name: 'PC', businessEntity: 'Profit Center', at: AT });
  s = reduce(s, { type: 'sourceAdded', imported: cepc.value, at: AT });
  s = reduce(s, { type: 'sourceAdded', imported: bukrs.value, at: AT });
  return reduce(s, { type: 'targetLoaded', target: t.value.target, at: AT });
}

const proposal = (): Proposal => ({
  origin: 'claude',
  createdAt: AT,
  items: [
    { sheet: 'Profit Center', field: 'Profit Center', kind: 'direct', sources: [{ table: 'CEPC', field: 'Profit Center' }], rationale: 'Same meaning.' },
    { sheet: 'Company Codes', field: 'Company Code', kind: 'direct', sources: [{ table: 'CEPC_BUKRS', field: 'Company Code' }], rationale: 'Same meaning.' },
  ],
});

describe('M23 mapping sheet export', () => {
  it('M23-01 one row per target field in Field List order, Table, Field and Comments empty when nothing is known', () => {
    const rows = mappingSheetRows(start().project);
    expect(rows).toHaveLength(4);
    expect(Object.keys(rows[0]!)).toEqual([...MAPPING_SHEET_COLUMNS]);
    expect([...MAPPING_SHEET_COLUMNS].slice(0, 9)).toEqual(['Sheet Name', 'Group Name', 'Field Description', 'Importance', 'Type', 'Length', 'Decimal', 'SAP Structure', 'SAP Field']);
    expect([...MAPPING_SHEET_COLUMNS].slice(9)).toEqual(['Table', 'Field', 'Comments']);
    expect(rows[0]).toMatchObject({ 'Sheet Name': 'Profit Center', 'SAP Field': 'Profit Center', Table: '', Field: '', Comments: '', Importance: 'mandatory' });
    expect(rows.map((r) => r['SAP Field'])).toEqual(['Profit Center', 'Region', 'Language', 'Company Code']);
  });

  it('M23-02 a proposal fills Table, Field and a comment whose first line says how sure it is; the tone follows the band', () => {
    const s = start();
    const lines = mappingSheetLines(s.project, proposal(), scoreProposal(s.project, proposal()));
    const pc = lines.find((l) => l.row['SAP Field'] === 'Profit Center')!;
    expect(pc.row).toMatchObject({ Table: 'CEPC', Field: 'Profit Center' });
    expect(String(pc.row['Comments'])).toBe('Green: Same meaning.');
    expect(pc.tone).toBe('green');
    expect(lines.find((l) => l.row['SAP Field'] === 'Language')!.tone).toBe('');
  });

  it('M23-03 an existing mapping fills Table and Field when there is no proposal for the row', () => {
    let s = reduce(start(), { type: 'proposalSet', proposal: proposal() });
    s = reduce(s, { type: 'proposalApplied', bands: ['green'], at: AT });
    const rows = mappingSheetRows(s.project);
    const cc = rows.find((r) => r['SAP Field'] === 'Company Code')!;
    expect(cc).toMatchObject({ Table: 'CEPC_BUKRS', Field: 'Company Code' });
    expect(String(cc['Comments'])).toContain('Already mapped');
  });

  it('M23-11 a none item is grey with its reason; the comment of a combine names the kind', () => {
    const s = start();
    const p: Proposal = {
      origin: 'claude',
      createdAt: AT,
      items: [
        { sheet: 'Profit Center', field: 'Language', kind: 'none', sources: [], rationale: 'No language in the source.' },
        { sheet: 'Profit Center', field: 'Region', kind: 'combine', sources: [{ table: 'CEPC', field: 'Country' }, { table: 'CEPC', field: 'Profit Center' }], rationale: 'Joined.', note: 'Join with a space.' },
      ],
    };
    const lines = mappingSheetLines(s.project, p, scoreProposal(s.project, p));
    const lang = lines.find((l) => l.row['SAP Field'] === 'Language')!;
    expect(lang.tone).toBe('grey');
    expect(lang.row['Comments']).toBe('No source: No language in the source.');
    const reg = lines.find((l) => l.row['SAP Field'] === 'Region')!;
    expect(reg.row).toMatchObject({ Table: 'CEPC, CEPC', Field: 'Country, Profit Center' });
    expect(String(reg.row['Comments'])).toContain('(combine)');
    expect(String(reg.row['Comments'])).toContain('Join with a space.');
  });
});

describe('M23 reading an edited sheet back', () => {
  const edited = (extra: Record<string, string>[]) => extra;
  const project = () => start().project;

  it('M23-04 filled rows become proposal items; empty rows are left out', () => {
    const r = proposalFromSheetRows(
      edited([
        { 'Sheet Name': 'Profit Center', 'SAP Field': 'Profit Center', Table: 'CEPC', Field: 'Profit Center' },
        { 'Sheet Name': 'Profit Center', 'SAP Field': 'Region', Table: '', Field: '' },
      ]),
      project(),
      AT,
    );
    expect(r.ok && r.proposal.items).toEqual([
      { sheet: 'Profit Center', field: 'Profit Center', kind: 'direct', sources: [{ table: 'CEPC', field: 'Profit Center' }], rationale: 'From the mapping sheet.' },
    ]);
  });

  it('M23-05 several fields with commas become a combine; one table for several fields is allowed', () => {
    const r = proposalFromSheetRows(
      edited([{ 'Sheet Name': 'Profit Center', 'SAP Field': 'Region', Table: 'CEPC', Field: 'Country, Profit Center', Note: 'joined with a space' }]),
      project(),
      AT,
    );
    expect(r.ok && r.proposal.items[0]).toMatchObject({ kind: 'combine', sources: [{ table: 'CEPC', field: 'Country' }, { table: 'CEPC', field: 'Profit Center' }], note: 'joined with a space' });
  });

  it('M23-06 Kind none and an explicit Kind are respected; header names are matched loosely', () => {
    const r = proposalFromSheetRows(
      edited([
        { 'sheet name': 'Profit Center', 'SAP FIELD': 'Language', kind: 'none' },
        { 'Sheet Name': 'Profit Center', 'SAP Field': 'Region', Table: 'CEPC', Field: 'Country', Kind: 'lookup' },
      ]),
      project(),
      AT,
    );
    expect(r.ok && r.proposal.items.map((i) => i.kind)).toEqual(['none', 'lookup']);
  });

  it('M23-07 bad rows are skipped with a reason, never silently: unknown field, count mismatch, bad kind, direct with two', () => {
    const r = proposalFromSheetRows(
      edited([
        { 'Sheet Name': 'Profit Center', 'SAP Field': 'Nope', Table: 'CEPC', Field: 'Country' },
        { 'Sheet Name': 'Profit Center', 'SAP Field': 'Region', Table: 'CEPC, CEPC_BUKRS, CEPC', Field: 'Country, Company Code' },
        { 'Sheet Name': 'Profit Center', 'SAP Field': 'Language', Table: 'CEPC', Field: 'Country', Kind: 'magic' },
        { 'Sheet Name': 'Company Codes', 'SAP Field': 'Company Code', Table: 'CEPC', Field: 'Country, Profit Center', Kind: 'direct' },
      ]),
      project(),
      AT,
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.filled).toBe(0);
    expect(r.warnings).toHaveLength(4);
    expect(r.warnings.join(' ')).toContain('not a target field');
    expect(r.warnings.join(' ')).toContain('2 fields');
  });

  it('M23-12 the generated first line of a comment is not read back as a note; own lines are kept; old Target Field sheets still read', () => {
    const r = proposalFromSheetRows(
      edited([
        { 'Sheet Name': 'Profit Center', 'SAP Field': 'Profit Center', Table: 'CEPC', Field: 'Profit Center', Comments: 'Green: Same meaning.\nChecked with the customer.' },
        { 'Sheet Name': 'Profit Center', 'SAP Field': 'Region', Table: 'CEPC', Field: 'Country', Comments: 'Yellow: Country is close.' },
        { 'Sheet Name': 'Company Codes', 'Target Field': 'Company Code', Table: 'CEPC_BUKRS', Field: 'Company Code' },
      ]),
      project(),
      AT,
    );
    if (!r.ok) throw new Error('read');
    expect(r.proposal.items.map((i) => i.note)).toEqual(['Checked with the customer.', undefined, undefined]);
    expect(r.filled).toBe(3);
  });

  it('M23-08 a file that is not a mapping sheet is refused', () => {
    const r = proposalFromSheetRows([{ Foo: 'x' }], project(), AT);
    expect(r.ok).toBe(false);
  });

  it('M23-09 Excel round trip: write the sheet, read it back, same answers', () => {
    const s = start();
    const header = [...MAPPING_SHEET_COLUMNS];
    const rows = mappingSheetRows(s.project, proposal(), scoreProposal(s.project, proposal())).map((r) => header.map((h) => String(r[h] ?? '')));
    const out = toXlsx([{ name: 'Mapping', header, rows }]);
    if (!out.ok) throw new Error('xlsx');
    const imp = importXlsx(out.value.bytes, { fileName: 'Mapping_Sheet.xlsx' });
    if (!imp.ok) throw new Error('import');
    const ds = imp.value.source.datasets[0]!;
    const data = imp.value.rows[0]!;
    const names = ds.fields.map((f) => f.displayName);
    const back = proposalFromSheetRows(data.rows.map((r) => Object.fromEntries(names.map((n, i) => [n, r[i] ?? '']))), s.project, AT);
    expect(back.ok && back.proposal.items.map((i) => `${i.sheet}.${i.field}=${i.sources.map((x) => `${x.table}.${x.field}`).join('+')}`)).toEqual([
      'Profit Center.Profit Center=CEPC.Profit Center',
      'Company Codes.Company Code=CEPC_BUKRS.Company Code',
    ]);
  });

  it('M23-10 a sheet edited in Excel goes through scoring and apply like any proposal', () => {
    const r = proposalFromSheetRows(
      edited([{ 'Sheet Name': 'Profit Center', 'SAP Field': 'Profit Center', Table: 'CEPC', Field: 'Profit Center' }]),
      project(),
      AT,
    );
    if (!r.ok) throw new Error('read');
    let s = reduce(start(), { type: 'proposalSet', proposal: r.proposal });
    s = reduce(s, { type: 'proposalApplied', bands: ['green', 'yellow', 'red'], at: AT });
    expect(s.project.mappingDefinition.mappings).toHaveLength(1);
  });
});
