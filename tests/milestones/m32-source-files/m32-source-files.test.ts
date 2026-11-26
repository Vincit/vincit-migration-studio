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

import { importCsv } from '@mms/file-import';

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
    const imp = csv('MARA.csv', 'A\n1\n');
    const after = reduce(s, { type: 'filesAttached', imported: imp, at: AT });
    expect(after.data).toEqual(s.data);
    expect(after.importDiagnostics[imp.source.id]!.map((d) => d.code)).toContain('ATTACH_NO_TABLE');
  });

  it('M32-13 an assignment attaches the file to the chosen table', () => {
    const s = withTables();
    const imp = csv('MARA.csv', 'ANLN1\n7\n');
    const after = reduce(s, {
      type: 'filesAttached',
      imported: imp,
      assignments: { [imp.source.datasets[0]!.id]: 'ds-struct-ANLA' },
      at: AT,
    });
    expect(after.data['ds-struct-ANLA']!.rows).toEqual([['7']]);
  });

  it('M32-14 attaching again replaces the rows of that table', () => {
    const one = reduce(withTables(), { type: 'filesAttached', imported: csv('ANLA.csv', 'ANLN1\n1\n'), at: AT });
    const two = reduce(one, { type: 'filesAttached', imported: csv('ANLA.csv', 'ANLN1\n2\n3\n'), at: AT });
    expect(two.data['ds-struct-ANLA']!.rows).toEqual([['2'], ['3']]);
  });

  it('M32-15 missing and extra columns are reported, and a file with no matching column is refused', () => {
    const s = withTables();
    const some = csv('ANLA.csv', 'ANLN1,ZZ\n1,x\n');
    const codes = reduce(s, { type: 'filesAttached', imported: some, at: AT }).importDiagnostics[some.source.id]!.map((d) => d.code);
    expect(codes).toContain('ATTACH_EXTRA_COLUMNS');
    const none = csv('ANLA.csv', 'FOO\n1\n');
    const refused = reduce(s, { type: 'filesAttached', imported: none, at: AT });
    expect(refused.data).toEqual(s.data);
    expect(refused.importDiagnostics[none.source.id]!.map((d) => d.code)).toContain('ATTACH_NO_MATCH');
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
