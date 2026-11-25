import { describe, expect, it } from 'vitest';
import { buildPayload } from '@mms/ai-harness';
import { importFieldDictionaryRows, sourceFromDictionary, type FieldDictionary } from '@mms/file-import';
import {
  autoImportTarget,
  buildFillRequest,
  createStudioState,
  buildGapRequest,
  generationRemovals,
  scoreProposal,
  generationSummary,
  suggestionGaps,
  itemsFromFill,
  mergeProposal,
  reduce,
  tablePlanFromProposal,
  type StudioState,
} from '@mms/studio-model';

const dict = (rows: string[][]): FieldDictionary => {
  const r = importFieldDictionaryRows([['Table', 'Field', 'Position', 'Key', 'Length', 'Description'], ...rows]);
  if (!r.ok) throw new Error('dict');
  return r.value.dictionary;
};

describe('M30 source datasets from structure', () => {
  const d = dict([
    ['ANLA', 'ANLN1', '3', 'X', '12', 'Main Asset Number'],
    ['ANLA', 'BUKRS', '2', 'X', '4', 'Company Code'],
    ['T001', 'BUKRS', '1', 'X', '4', 'Company Code'],
  ]);

  it('M30-01 one dataset per table, fields in position order, with descriptions, key and length, and no rows', () => {
    const r = sourceFromDictionary(d);
    expect(r.rows).toEqual([]);
    expect(r.source.id).toBe('src-source-structure');
    const anla = r.source.datasets.find((x) => x.name === 'ANLA')!;
    expect(anla.id).toBe('ds-struct-ANLA');
    expect(anla.fields.map((f) => f.technicalName)).toEqual(['BUKRS', 'ANLN1']);
    expect(anla.fields[1]).toMatchObject({ id: 'f-struct-ANLA-ANLN1', description: 'Main Asset Number', isKey: true, length: 12 });
    expect(r.source.datasets).toHaveLength(2);
  });

  it('M30-01b ids follow the field name, not its position, so a changed structure keeps them', () => {
    const a = sourceFromDictionary(dict([['T', 'A', '1', '', '', ''], ['T', 'B', '2', '', '', '']]));
    const b = sourceFromDictionary(dict([['T', 'NEW', '1', '', '', ''], ['T', 'A', '2', '', '', ''], ['T', 'B', '3', '', '', '']]));
    const id = (s: typeof a, n: string) => s.source.datasets[0]!.fields.find((f) => f.technicalName === n)!.id;
    expect(id(b, 'A')).toBe(id(a, 'A'));
    expect(id(b, 'B')).toBe(id(a, 'B'));
  });

  it('M30-02 a table list limits the datasets, ignoring case', () => {
    const r = sourceFromDictionary(d, ['anla']);
    expect(r.source.datasets.map((x) => x.name)).toEqual(['ANLA']);
  });

  it('M30-03 a listed table that is not in the dictionary gives no dataset', () => {
    const r = sourceFromDictionary(d, ['ANLA', 'MARA']);
    expect(r.source.datasets.map((x) => x.name)).toEqual(['ANLA']);
  });

  it('M30-04 a field name used twice stays two fields with distinct ids (the second is suffixed)', () => {
    const r = sourceFromDictionary(dict([['X1', 'F', '1', '', '', ''], ['X1', 'F', '2', '', '', '']]));
    const ids = r.source.datasets[0]!.fields.map((f) => f.id);
    expect(ids).toEqual(['f-struct-X1-F', 'f-struct-X1-F-2']);
  });
});

const AT = '2026-11-25T10:00:00.000Z';
const TARGET = 'Structure,Field,Type,Length,Importance,Key\nGeneral,BUKRS,Text,4,mandatory,X\nGeneral,ANLN1,Text,12,mandatory,X';

/** A finalized suggestions list: BUKRS from T001, ANLN1 from ANLA. */
function suggested(finalize = true, names: [string, string] = ['T001', 'ANLA'], target = TARGET, entity = 'Fixed Asset'): StudioState {
  const t = autoImportTarget({ name: 't.csv', content: target }, entity);
  if (!t.ok) throw new Error('target');
  let s = reduce(createStudioState({ id: 'p', name: 'A', businessEntity: entity, at: AT }), {
    type: 'targetLoaded',
    target: t.value.target,
    at: AT,
  });
  const r = buildFillRequest(s.project, { entity, system: 'SAP' })!;
  const read = itemsFromFill(
    {
      rows: r.fieldList.map((row, i) => ({
        id: row.id,
        kind: 'direct' as const,
        sources: [{ table: names[i % 2]!, field: row.field }],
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
const withStructure = (s: StudioState, rows: string[][]): StudioState =>
  reduce(s, { type: 'dictionaryLoaded', dictionary: dict(rows), diagnostics: [], at: AT });
const FULL = [
  ['T001', 'BUKRS', '1', 'X', '4', 'Company Code'],
  ['ANLA', 'ANLN1', '1', 'X', '12', 'Main Asset Number'],
];

describe('M30 generating the mapping', () => {
  it('M30-05 not finalized: nothing happens and the reason says so', () => {
    const s = withStructure(suggested(false), FULL);
    expect(reduce(s, { type: 'mappingGenerated', at: AT })).toBe(s);
    expect(generationSummary(s)).toMatchObject({ ready: false, reason: 'Finalize the suggestions first' });
  });

  it('M30-06 finalized but no structure: nothing happens and the reason says so', () => {
    const s = suggested();
    expect(reduce(s, { type: 'mappingGenerated', at: AT })).toBe(s);
    expect(generationSummary(s)).toMatchObject({ ready: false, reason: 'No structure received yet' });
  });

  it('M30-07 one of two tables received: a structure source, mappings only where they resolve, the rest listed missing', () => {
    const s = reduce(withStructure(suggested(), [FULL[0]!]), { type: 'mappingGenerated', at: AT });
    const src = s.project.sourceDefinitions.find((x) => x.id === 'src-source-structure');
    expect(src?.datasets.map((d) => d.name)).toEqual(['T001']);
    const ms = s.project.mappingDefinition.mappings;
    expect(ms).toHaveLength(1);
    expect(ms.every((m) => m.status === 'needsReview')).toBe(true);
    expect(generationSummary(s)).toMatchObject({ ready: true, received: 1, needed: 2, missingTables: ['ANLA'], mapped: 1 });
  });

  it('M30-08 generating twice does not duplicate anything', () => {
    const once = reduce(withStructure(suggested(), FULL), { type: 'mappingGenerated', at: AT });
    const twice = reduce(once, { type: 'mappingGenerated', at: AT });
    expect(twice.project.mappingDefinition.mappings).toHaveLength(2);
    expect(twice.project.sourceDefinitions.filter((x) => x.id === 'src-source-structure')).toHaveLength(1);
  });

  it('M30-09 a mapping the user already made is not changed', () => {
    const once = reduce(withStructure(suggested(), FULL), { type: 'mappingGenerated', at: AT });
    const mine = once.project.mappingDefinition.mappings[0]!;
    const approved = { ...once, project: { ...once.project, mappingDefinition: { ...once.project.mappingDefinition, mappings: [{ ...mine, status: 'mapped' as const }, ...once.project.mappingDefinition.mappings.slice(1)] } } };
    const again = reduce(approved, { type: 'mappingGenerated', at: AT });
    expect(again.project.mappingDefinition.mappings[0]!.status).toBe('mapped');
  });

  it('M30-10 names that differ only in case still resolve', () => {
    const s = reduce(withStructure(suggested(true, ['t001', 'anla']), FULL), { type: 'mappingGenerated', at: AT });
    expect(s.project.mappingDefinition.mappings).toHaveLength(2);
  });
});

const gapAnswer = (sheet: string, field: string, table: string, f: string) => ({
  sheet,
  field,
  kind: 'direct' as const,
  sources: [{ table, field: f }],
  confidence: 'medium' as const,
  rationale: 'closest field',
});
/** ANLN1 is suggested from ANLA.ANLN1 but ANLA has no such field: that is a gap. */
const GAP_STRUCTURE = [
  ['T001', 'BUKRS', '1', 'X', '4', 'Company Code'],
  ['ANLA', 'ANLN1_NEW', '1', 'X', '12', 'Main Asset Number'],
  ['ANLA', 'AKTIV', '2', '', '8', 'Capitalization date'],
];

describe('M30 near-misses', () => {
  it('M30-11 a received table without the suggested field is a gap; a missing table and an edited row are not', () => {
    const gaps = suggestionGaps(withStructure(suggested(), GAP_STRUCTURE));
    expect(gaps.map((g) => `${g.sheet}.${g.field}`)).toEqual(['General.ANLN1']);
    expect(suggestionGaps(withStructure(suggested(), [GAP_STRUCTURE[0]!]))).toEqual([]);
    let s = suggested(false);
    s = reduce(s, { type: 'suggestionEdited', sheet: 'General', field: 'ANLN1', sources: [{ table: 'ANLA', field: 'ANLN1' }], at: AT });
    s = reduce(s, { type: 'suggestionsFinalized', at: AT });
    expect(suggestionGaps(withStructure(s, GAP_STRUCTURE))).toEqual([]);
  });

  it('M30-12 the gap request holds only the gap fields and the tables they name, and passes the payload guard', () => {
    const s = reduce(withStructure(suggested(), GAP_STRUCTURE), { type: 'mappingGenerated', at: AT });
    const req = buildGapRequest(s, { entity: 'Fixed Asset', system: 'SAP ECC 6.0' })!;
    expect(req.target.sheets.flatMap((x) => x.fields.map((f) => f.name))).toEqual(['ANLN1']);
    expect(req.sourceTables.map((x) => x.table)).toEqual(['ANLA']);
    expect(req.sourceTables[0]!.fields.map((f) => f.name)).toEqual(['ANLN1_NEW', 'AKTIV']);
    expect(buildPayload('propose-mapping', req).ok).toBe(true);
    expect(buildGapRequest(withStructure(suggested(), FULL), { entity: 'x', system: 'y' })).toBeUndefined();
  });

  it('M30-13 a real answer is applied for review; an answer naming a field not in the structure is ignored (review focus)', () => {
    const s = reduce(withStructure(suggested(), GAP_STRUCTURE), { type: 'mappingGenerated', at: AT });
    const before = s.project.mappingDefinition.mappings.length;
    const bad = reduce(s, { type: 'gapsAnswered', items: [gapAnswer('General', 'ANLN1', 'ANLA', 'NOPE')], at: AT });
    expect(bad.project.mappingDefinition.mappings).toHaveLength(before);
    expect(suggestionGaps(bad)).toHaveLength(1);
    const good = reduce(s, { type: 'gapsAnswered', items: [gapAnswer('General', 'ANLN1', 'ANLA', 'ANLN1_NEW')], at: AT });
    expect(good.project.mappingDefinition.mappings).toHaveLength(before + 1);
    expect(good.project.mappingDefinition.mappings.every((m) => m.status === 'needsReview')).toBe(true);
    expect(good.proposal?.finalizedAt).toBe(AT);
    expect(suggestionGaps(good)).toEqual([]);
  });

  it('M30-14 an answer never changes a row that is not a gap', () => {
    const s = reduce(withStructure(suggested(), GAP_STRUCTURE), { type: 'mappingGenerated', at: AT });
    const after = reduce(s, { type: 'gapsAnswered', items: [gapAnswer('General', 'BUKRS', 'ANLA', 'AKTIV')], at: AT });
    expect(after.proposal?.items.find((i) => i.field === 'BUKRS')?.sources).toEqual([{ table: 'T001', field: 'BUKRS' }]);
  });
});

describe('M30 a second business object (AC-7)', () => {
  const BP_TARGET = [
    'Structure,Field,Type,Length,Importance,Key',
    'Partner,Partner Number,Text,10,mandatory,X',
    'Partner,Name,Text,35,mandatory,',
    'Address,Street,Text,40,,',
  ].join('\n');
  const BP_STRUCTURE = [
    ['LFA1', 'Partner Number', '1', 'X', '10', 'Supplier account number'],
    ['LFA1', 'Street', '2', '', '40', 'House number and street'],
    ['KNA1', 'Name', '1', '', '35', 'Name 1'],
  ];

  it('M30-15 the same events give a mapping for a different target, source system and names', () => {
    const none = suggested(true, ['LFA1', 'KNA1'], BP_TARGET, 'Business Partner');
    expect(generationSummary(none)).toMatchObject({ ready: false, reason: 'No structure received yet' });
    const s = reduce(withStructure(none, BP_STRUCTURE), { type: 'mappingGenerated', at: AT });
    const ms = s.project.mappingDefinition.mappings;
    expect(ms).toHaveLength(3);
    expect(ms.every((m) => m.status === 'needsReview')).toBe(true);
    expect(s.project.sourceDefinitions.find((x) => x.id === 'src-source-structure')?.datasets.map((d) => d.name)).toEqual(['LFA1', 'KNA1']);
    expect(generationSummary(s)).toMatchObject({ ready: true, received: 2, needed: 2, missingTables: [], mapped: 3 });
  });
});

describe('M30 review fixes', () => {
  const generated = () => reduce(withStructure(suggested(), FULL), { type: 'mappingGenerated', at: AT });

  it('M30-16 loading a changed structure does not relabel the structure-built fields (review #1)', () => {
    const s = reduce(generated(), {
      type: 'dictionaryLoaded',
      dictionary: dict([['ANLA', 'NEWF', '1', '', '', ''], ['ANLA', 'ANLN1', '2', 'X', '12', 'Main Asset Number']]),
      diagnostics: [],
      at: AT,
    });
    const ds = s.project.sourceDefinitions.find((x) => x.id === 'src-source-structure')!.datasets.find((d) => d.name === 'ANLA')!;
    expect(ds.fields.map((f) => f.technicalName)).toEqual(['ANLN1']);
  });

  it('M30-17 generating again never drops mappings silently: it refuses and says which, unless forced (review #2)', () => {
    const base = generated();
    const changed = reduce(base, {
      type: 'dictionaryLoaded',
      dictionary: dict([['T001', 'BUKRS', '1', 'X', '4', 'Company Code'], ['ANLA', 'OTHER', '1', '', '8', 'Other']]),
      diagnostics: [],
      at: AT,
    });
    expect(generationRemovals(changed)).toEqual(['General.ANLN1']);
    expect(reduce(changed, { type: 'mappingGenerated', at: AT })).toBe(changed);
    const forced = reduce(changed, { type: 'mappingGenerated', at: AT, force: true });
    expect(forced.project.mappingDefinition.mappings).toHaveLength(base.project.mappingDefinition.mappings.length - 1);
    expect(generationRemovals(base)).toEqual([]);
  });

  it("M30-18 Claude's answer for a near-miss is at most yellow and says Claude chose it (review #3)", () => {
    const s = reduce(withStructure(suggested(), GAP_STRUCTURE), { type: 'mappingGenerated', at: AT });
    const good = reduce(s, { type: 'gapsAnswered', items: [gapAnswer('General', 'ANLN1', 'ANLA', 'ANLN1_NEW')], at: AT });
    const scored = scoreProposal(good.project, good.proposal!, { plan: good.tablePlan, dictionary: good.dictionary });
    const row = scored.find((x) => x.item.field === 'ANLN1')!;
    expect(row.band).toBe('yellow');
    expect(row.reasons.join(' ')).toContain('closest match');
  });

  it('M30-19 rows whose table has no structure yet are counted as waiting, not as green (review #4)', () => {
    const s = reduce(withStructure(suggested(), [FULL[0]!]), { type: 'mappingGenerated', at: AT });
    const sum = generationSummary(s);
    expect(sum.counts.awaitingStructure).toBe(1);
    expect(sum.counts.green + sum.counts.yellow + sum.counts.red).toBe(1);
  });
});

describe('M31 structure tables without pre-fill', () => {
  it('M31-05 applying the structure builds the tables and creates no mapping', () => {
    const s = reduce(withStructure(suggested(), FULL), { type: 'structureApplied', at: AT });
    const src = s.project.sourceDefinitions.find((x) => x.id === 'src-source-structure');
    expect(src?.datasets.map((d) => d.name).sort()).toEqual(['ANLA', 'T001']);
    expect(s.project.mappingDefinition.mappings).toHaveLength(0);
  });

  it('M31-06 applying the structure is blocked until suggestions are finalized and a structure is received', () => {
    const none = suggested();
    expect(reduce(none, { type: 'structureApplied', at: AT })).toBe(none);
    const open = withStructure(suggested(false), FULL);
    expect(reduce(open, { type: 'structureApplied', at: AT })).toBe(open);
  });

  it('M31-07 applying the structure refuses to drop a mapping unless forced', () => {
    const base = reduce(withStructure(suggested(), FULL), { type: 'mappingGenerated', at: AT });
    const changed = reduce(base, {
      type: 'dictionaryLoaded',
      dictionary: dict([['T001', 'BUKRS', '1', 'X', '4', 'Company Code'], ['ANLA', 'OTHER', '1', '', '8', 'Other']]),
      diagnostics: [],
      at: AT,
    });
    expect(reduce(changed, { type: 'structureApplied', at: AT })).toBe(changed);
    const forced = reduce(changed, { type: 'structureApplied', at: AT, force: true });
    expect(forced.project.mappingDefinition.mappings).toHaveLength(base.project.mappingDefinition.mappings.length - 1);
  });
});
