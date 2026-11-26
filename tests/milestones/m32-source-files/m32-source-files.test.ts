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
