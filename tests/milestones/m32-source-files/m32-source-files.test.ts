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
