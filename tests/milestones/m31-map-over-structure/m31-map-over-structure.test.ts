import { describe, expect, it } from 'vitest';
import { importFieldDictionaryRows, sourceFromDictionary } from '@mms/file-import';
import {
  autoImportTarget,
  candidateSources,
  createStudioState,
  draftToMapping,
  emptyDraft,
  reduce,
  upsertMapping,
  type StudioState,
} from '@mms/studio-model';
import type { FieldMapping } from '@mms/mapping-core';

const AT = '2026-11-25T10:00:00.000Z';
const TARGET = [
  'Structure,Field,Type,Length,Importance,Key',
  'General,Company Code,Text,4,mandatory,X',
  'General,Posting Date,Date,,,',
].join('\n');

function project(rows: string[][]): StudioState {
  const t = autoImportTarget({ name: 't.csv', content: TARGET }, 'Thing');
  if (!t.ok) throw new Error('target');
  const d = importFieldDictionaryRows([['Table', 'Field', 'Position', 'Length', 'Description'], ...rows]);
  if (!d.ok) throw new Error('dict');
  let s = reduce(createStudioState({ id: 'p', name: 'A', businessEntity: 'Thing', at: AT }), { type: 'targetLoaded', target: t.value.target, at: AT });
  s = reduce(s, { type: 'sourceAdded', imported: sourceFromDictionary(d.value.dictionary), at: AT });
  return s;
}
const ids = (s: StudioState, field: string) => {
  const st = s.project.targetDefinition!.structures[0]!;
  return { structureId: st.id as string, fieldId: st.fields.find((f) => f.displayName === field)!.id as string };
};

const ROWS = [
  ['T001', 'BUKRS', '1', '4', 'Company Code'],
  ['T001', 'BUTXT', '2', '25', 'Name of company code'],
  ['T001', 'WAERS', '3', '5', 'Currency Key'],
  ['ANLA', 'ANLN1', '1', '12', 'Asset Number'],
];

describe('M31 candidate source fields', () => {
  it('M31-01 the best match comes first: same words and a length that fits beat a longer field', () => {
    const s = project(ROWS);
    const { structureId, fieldId } = ids(s, 'Company Code');
    const c = candidateSources(s.project, structureId, fieldId);
    expect(c[0]).toMatchObject({ datasetName: 'T001', fieldName: 'BUKRS' });
    expect(c.map((x) => x.fieldName)).toContain('BUTXT');
    expect(c.map((x) => x.fieldName)).not.toContain('WAERS');
  });

  it('M31-02 with nothing similar the list is empty', () => {
    const s = project(ROWS);
    const { structureId, fieldId } = ids(s, 'Posting Date');
    expect(candidateSources(s.project, structureId, fieldId)).toEqual([]);
  });

  it('M31-03 the limit holds across several tables', () => {
    const many = Array.from({ length: 10 }, (_, i) => [`T${i}`, `CODE${i}`, '1', '4', 'Company code']);
    const s = project(many);
    const { structureId, fieldId } = ids(s, 'Company Code');
    expect(candidateSources(s.project, structureId, fieldId, 3)).toHaveLength(3);
    expect(candidateSources(s.project, structureId, fieldId)).toHaveLength(5);
  });

  it('M31-04 a field already used by another mapping is still offered and says so', () => {
    let s = project(ROWS);
    const company = ids(s, 'Company Code');
    const posting = ids(s, 'Posting Date');
    const ds = s.project.sourceDefinitions[0]!.datasets.find((d) => d.name === 'T001')!;
    const bukrs = ds.fields.find((f) => f.technicalName === 'BUKRS')!;
    const draft = { ...emptyDraft('direct'), source: { datasetId: ds.id, fieldId: bukrs.id } };
    const r = draftToMapping(s.project, posting.structureId, posting.fieldId, draft, { needsReview: true });
    if (!r.ok) throw new Error('mapping');
    s = { ...s, project: upsertMapping(s.project, r.mapping as FieldMapping, AT) };
    const c = candidateSources(s.project, company.structureId, company.fieldId);
    const top = c.find((x) => x.fieldName === 'BUKRS')!;
    expect(top.reasons.join(' ')).toContain('Already used for Posting Date');
  });
});

describe('M31 candidate words', () => {
  it('M31-13 camelCase names match words, and small words do not count', () => {
    const s = project([
      ['T1', 'ProfitCenter', '1', '10', ''],
      ['T1', 'DOB', '2', '8', 'Date of birth'],
    ]);
    const { structureId, fieldId } = ids(s, 'Company Code');
    expect(candidateSources(s.project, structureId, fieldId)).toEqual([]);
    const t = autoImportTarget({ name: 't.csv', content: 'Structure,Field,Type,Length,Importance,Key\nG,Profit Center,Text,10,,\nG,Name of the company,Text,35,,' }, 'X');
    if (!t.ok) throw new Error('target');
    const s2 = reduce(s, { type: 'targetLoaded', target: t.value.target, at: AT });
    const st = s2.project.targetDefinition!.structures[0]!;
    const pc = st.fields.find((f) => f.displayName === 'Profit Center')!;
    const nm = st.fields.find((f) => f.displayName === 'Name of the company')!;
    expect(candidateSources(s2.project, st.id, pc.id)[0]?.fieldName).toBe('ProfitCenter');
    expect(candidateSources(s2.project, st.id, nm.id).map((c) => c.fieldName)).not.toContain('DOB');
  });
});

