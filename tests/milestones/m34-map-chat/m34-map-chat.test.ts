import { describe, expect, it } from 'vitest';
import { buildPayload, checkMapAssist, JOBS, previewJob, type MapAssistInput, type MapAssistOutput } from '@mms/ai-harness';

const input = (over: Partial<MapAssistInput> = {}): MapAssistInput => ({
  entity: 'Fixed Asset',
  system: 'the source system',
  question: 'Where should the company code come from?',
  history: [],
  scope: { sheet: 'General', field: 'Company Code' },
  target: {
    name: 'T',
    sheets: [{ name: 'General', fields: [{ name: 'Company Code', type: 'text', length: 4, required: true }, { name: 'Asset' }] }],
  },
  sourceTables: [
    { table: 'ANLA', fields: [{ name: 'BUKRS', description: 'Company Code' }, { name: 'ANLN1' }] },
  ],
  current: [{ sheet: 'General', field: 'Company Code', kind: 'none', sources: [], status: 'draft' }],
  ...over,
});
const answer = (over: Partial<MapAssistOutput['changes'][number]> = {}): MapAssistOutput => ({
  reply: 'Use BUKRS.',
  changes: [{ sheet: 'General', field: 'Company Code', action: 'setDirect', source: { table: 'ANLA', field: 'BUKRS' }, why: 'Same meaning.', ...over }],
});

describe('M34 the map-assist job', () => {
  it('M34-01 a valid input passes the guard and the preview carries the question', async () => {
    expect(buildPayload('map-assist', input()).ok).toBe(true);
    const p = await previewJob('map-assist', input(), () => '{{payload}}');
    expect(p.ok && p.payloadJson).toContain('Where should the company code come from?');
  });

  it('M34-02 a key that looks like data is refused', () => {
    const bad = input({ current: [{ sheet: 'General', field: 'Asset', kind: 'constant', sources: [], status: 'approved', rows: ['x'] } as never] });
    expect(buildPayload('map-assist', bad).ok).toBe(false);
    const bad2 = { ...input(), value: '1000' };
    expect(buildPayload('map-assist', bad2).ok).toBe(false);
  });

  it('M34-03 mechanical checks catch unknown fields and incomplete changes', () => {
    const i = input();
    expect(checkMapAssist(i, answer({ source: { table: 'ANLA', field: 'NOPE' } })).join(' ')).toContain('not in the source structure');
    expect(checkMapAssist(i, answer({ field: 'Region' })).join(' ')).toContain('not a target field');
    expect(checkMapAssist(i, answer({ source: undefined as never })).join(' ')).toContain('needs a source');
    expect(checkMapAssist(i, answer({ action: 'setConstant', source: undefined as never })).join(' ')).toContain('needs constantText');
  });

  it('M34-04 a valid answer has no issues', () => {
    expect(checkMapAssist(input(), answer())).toEqual([]);
    expect(checkMapAssist(input(), { reply: 'Nothing to change.', changes: [] })).toEqual([]);
  });

  it('M34-05 the job is registered', () => {
    expect(Object.keys(JOBS)).toContain('map-assist');
  });
});

import { buildPayload as guard } from '@mms/ai-harness';
import { importFieldDictionaryRows, sourceFromDictionary } from '@mms/file-import';
import {
  applyChange,
  autoImportTarget,
  buildMapAssistRequest,
  createStudioState,
  draftToMapping,
  reduce,
  validateChanges,
  type StudioState,
} from '@mms/studio-model';

const AT = '2026-11-26T14:00:00.000Z';
function project(approveFirst = false): StudioState {
  const t = autoImportTarget(
    { name: 't.csv', content: 'Structure,Field,Type,Length,Importance,Key\nGeneral,Company Code,Text,4,mandatory,X\nGeneral,Asset,Text,12,mandatory,X\nOrigin,Country,Text,2,,' },
    'Fixed Asset',
  );
  if (!t.ok) throw new Error('t');
  const d = importFieldDictionaryRows([['Table', 'Field', 'Position', 'Description'], ['ANLA', 'BUKRS', '1', 'Company Code'], ['ANLA', 'ANLN1', '2', 'Asset'], ['T001', 'LAND1', '1', 'Country']]);
  if (!d.ok) throw new Error('d');
  let s = reduce(createStudioState({ id: 'p', name: 'A', businessEntity: 'Fixed Asset', at: AT }), { type: 'targetLoaded', target: t.value.target, at: AT });
  s = reduce(s, { type: 'sourceAdded', imported: sourceFromDictionary(d.value.dictionary), at: AT });
  if (approveFirst) {
    const st = s.project.targetDefinition!.structures.find((x) => x.displayName === 'General')!;
    const f = st.fields.find((x) => x.displayName === 'Asset')!;
    const ds = s.project.sourceDefinitions[0]!.datasets.find((x) => x.name === 'ANLA')!;
    const r = draftToMapping(s.project, st.id, f.id, { type: 'direct', source: { datasetId: ds.id, fieldId: ds.fields.find((x) => x.technicalName === 'ANLN1')!.id } });
    if (!r.ok) throw new Error('m');
    s = reduce(s, { type: 'mappingSaved', mapping: { ...r.mapping, status: 'mapped' }, at: AT });
  }
  return s;
}
const ids = (s: StudioState) => {
  const st = s.project.targetDefinition!.structures.find((x) => x.displayName === 'General')!;
  return { structureId: st.id as string, company: st.fields.find((x) => x.displayName === 'Company Code')!.id as string, asset: st.fields.find((x) => x.displayName === 'Asset')!.id as string };
};
const base = { entity: 'Fixed Asset', system: 'the source system' };

describe('M34 request, validation and apply', () => {
  it('M34-06 the request holds the scoped structure, all source tables, current mappings by name, and passes the guard', () => {
    const s = project(true);
    const i = ids(s);
    const r = buildMapAssistRequest(s, { ...base, question: 'Which source?', history: [], scope: { structureId: i.structureId, fieldId: i.company } })!;
    expect(r.target.sheets.map((x) => x.name)).toEqual(['General']);
    expect(r.sourceTables.map((x) => x.table)).toEqual(['ANLA', 'T001']);
    expect(r.scope).toEqual({ sheet: 'General', field: 'Company Code' });
    // With a field selected only that field's current mapping is sent.
    expect(r.current.map((c) => c.field)).toEqual(['Company Code']);
    const whole = buildMapAssistRequest(s, { ...base, question: 'Which source?', history: [], scope: { structureId: i.structureId } })!;
    expect(whole.current).toContainEqual({ sheet: 'General', field: 'Asset', kind: 'direct', sources: [{ table: 'ANLA', field: 'ANLN1' }], status: 'approved' });
    expect(JSON.stringify(r)).not.toContain('f-struct');
    expect(guard('map-assist', r).ok).toBe(true);
  });

  it('M34-07 a valid change becomes a card with resolved ids', () => {
    const s = project();
    const i = ids(s);
    const { cards, dropped } = validateChanges(s, { structureId: i.structureId, fieldId: i.company }, 'company code?', [
      { sheet: 'General', field: 'Company Code', action: 'setDirect', source: { table: 'anla', field: 'bukrs' }, why: 'Same meaning.' },
    ]);
    expect(dropped).toEqual([]);
    expect(cards[0]).toMatchObject({ structureId: i.structureId, fieldId: i.company, action: 'setDirect', replacesApproved: false });
    expect(cards[0]!.source?.label).toBe('ANLA.BUKRS');
  });

  it('M34-08 an unknown target or source is dropped with a reason', () => {
    const s = project();
    const i = ids(s);
    const { cards, dropped } = validateChanges(s, { structureId: i.structureId }, 'q', [
      { sheet: 'General', field: 'Nope', action: 'remove', why: 'x' },
      { sheet: 'General', field: 'Company Code', action: 'setDirect', source: { table: 'ANLA', field: 'ZZ' }, why: 'x' },
    ]);
    expect(cards).toEqual([]);
    expect(dropped).toHaveLength(2);
  });

  it('M34-09 a change to an approved row needs the field selected or named in the question', () => {
    const s = project(true);
    const i = ids(s);
    const change = [{ sheet: 'General', field: 'Asset', action: 'remove' as const, why: 'x' }];
    expect(validateChanges(s, { structureId: i.structureId }, 'clean up the mapping', change).cards).toEqual([]);
    expect(validateChanges(s, { structureId: i.structureId }, 'is Asset right?', change).cards).toHaveLength(1);
    expect(validateChanges(s, { structureId: i.structureId, fieldId: i.asset }, 'is this right?', change).cards[0]!.replacesApproved).toBe(true);
  });

  it('M34-10 applying makes a needs-review mapping, a constant, or removes one', () => {
    const s = project();
    const i = ids(s);
    const { cards } = validateChanges(s, { structureId: i.structureId }, 'q', [
      { sheet: 'General', field: 'Company Code', action: 'setDirect', source: { table: 'ANLA', field: 'BUKRS' }, why: 'x' },
      { sheet: 'General', field: 'Asset', action: 'setConstant', constantText: 'A1', why: 'x' },
    ]);
    let p = s.project;
    for (const c of cards) p = applyChange(p, c, AT);
    const ms = p.mappingDefinition.mappings;
    expect(ms.map((m) => [m.mappingType, m.status])).toEqual([['direct', 'needsReview'], ['constant', 'needsReview']]);
    const rm = validateChanges({ ...s, project: p }, { structureId: i.structureId }, 'q', [{ sheet: 'General', field: 'Company Code', action: 'remove', why: 'x' }]);
    expect(applyChange(p, rm.cards[0]!, AT).mappingDefinition.mappings).toHaveLength(1);
  });

  it('M34-11 applying the same card twice leaves one mapping', () => {
    const s = project();
    const i = ids(s);
    const { cards } = validateChanges(s, { structureId: i.structureId }, 'q', [{ sheet: 'General', field: 'Company Code', action: 'setDirect', source: { table: 'ANLA', field: 'BUKRS' }, why: 'x' }]);
    const once = applyChange(s.project, cards[0]!, AT);
    expect(applyChange(once, cards[0]!, AT).mappingDefinition.mappings).toHaveLength(1);
  });
});


import { applyCard, mapAssistBlock, parseChanges } from '@mms/studio-model';

describe('M34 review fixes', () => {
  it('M34-12 a constant the field cannot hold is dropped before it becomes a card', () => {
    const tgt = autoImportTarget({ name: 't.csv', content: 'Structure,Field,Type,Length,Importance,Key\nGeneral,Count,Integer,4,,' }, 'X');
    if (!tgt.ok) throw new Error('t');
    const s = reduce(createStudioState({ id: 'p', name: 'A', businessEntity: 'X', at: AT }), { type: 'targetLoaded', target: tgt.value.target, at: AT });
    const st = s.project.targetDefinition!.structures[0]!;
    const bad = validateChanges(s, { structureId: st.id as string }, 'q', [{ sheet: 'General', field: 'Count', action: 'setConstant', constantText: 'ABC', why: 'x' }]);
    expect(bad.cards).toEqual([]);
    expect(bad.dropped.join(' ')).toContain('cannot hold');
    const good = validateChanges(s, { structureId: st.id as string }, 'q', [{ sheet: 'General', field: 'Count', action: 'setConstant', constantText: '12', why: 'x' }]);
    expect(good.cards).toHaveLength(1);
  });

  it('M34-13 malformed changes are dropped with a reason and the rest is kept', () => {
    const r = parseChanges([
      { sheet: 'S', field: 'F', action: 'setLookup', why: '' },
      { sheet: 'S', field: 123, action: 'remove', why: 'x' },
      { sheet: 'S', field: 'F', action: 'setConstant', constantText: 5, why: 'x' },
      { sheet: 'S', field: 'G', action: 'remove', why: 'ok' },
    ]);
    expect(r.changes).toHaveLength(1);
    expect(r.dropped).toHaveLength(3);
    expect(parseChanges('nope').changes).toEqual([]);
  });

  it('M34-14 a field name counts only as a whole word in the question', () => {
    const s = project(true);
    const i = ids(s);
    const change = [{ sheet: 'General', field: 'Asset', action: 'remove' as const, why: 'x' }];
    expect(validateChanges(s, { structureId: i.structureId }, 'why is the assetclass column empty?', change).cards).toEqual([]);
    expect(validateChanges(s, { structureId: i.structureId }, 'is Asset right?', change).cards).toHaveLength(1);
  });

  it('M34-15 removing a field that has no mapping is dropped', () => {
    const s = project();
    const i = ids(s);
    const r = validateChanges(s, { structureId: i.structureId }, 'q', [{ sheet: 'General', field: 'Company Code', action: 'remove', why: 'x' }]);
    expect(r.cards).toEqual([]);
  });

  it('M34-16 a card is checked again when applied: approved since, or gone', () => {
    const s = project();
    const i = ids(s);
    const { cards } = validateChanges(s, { structureId: i.structureId }, 'q', [{ sheet: 'General', field: 'Company Code', action: 'setDirect', source: { table: 'ANLA', field: 'BUKRS' }, why: 'x' }]);
    expect(applyCard(s.project, cards[0]!, AT).ok).toBe(true);
    // the user approved that field by hand in the meantime
    const approved = applyCard(s.project, { ...cards[0]! }, AT);
    const hand = { ...approved.project, mappingDefinition: { ...approved.project.mappingDefinition, mappings: approved.project.mappingDefinition.mappings.map((m) => ({ ...m, status: 'mapped' as const })) } };
    const again = applyCard(hand, cards[0]!, AT);
    expect(again.ok).toBe(false);
    expect(again.reason).toContain('approved');
    expect(applyCard({ ...s.project, targetDefinition: undefined }, cards[0]!, AT).ok).toBe(false);
  });

  it('M34-17 long history texts are cut to what the job accepts, and a reason is given when nothing can be sent', () => {
    const s = project();
    const i = ids(s);
    const r = buildMapAssistRequest(s, { ...base, question: 'q', history: [{ role: 'assistant', text: 'x'.repeat(9000) }], scope: { structureId: i.structureId } })!;
    expect(r.history[0]!.text.length).toBeLessThanOrEqual(4000);
    expect(guard('map-assist', r).ok).toBe(true);
    const bare = reduce(createStudioState({ id: 'p', name: 'A', businessEntity: 'X', at: AT }), { type: 'projectRenamed', name: 'A', businessEntity: 'X', at: AT });
    expect(mapAssistBlock(bare, { structureId: 'nope' })).toBeDefined();
    expect(mapAssistBlock(s, { structureId: i.structureId })).toBeUndefined();
  });

  it('M34-18 the job check uses the same case rule as the app', () => {
    expect(checkMapAssist(input(), answer({ sheet: 'general', field: 'company code' }))).toEqual([]);
  });
});
