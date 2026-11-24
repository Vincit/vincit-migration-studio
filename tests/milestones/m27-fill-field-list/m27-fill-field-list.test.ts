import { describe, expect, it } from 'vitest';
import { importCsv, importFieldDictionary } from '@mms/file-import';
import { buildPayload, checkFillFieldList, runJob, type FillFieldListInput, type FillFieldListOutput } from '@mms/ai-harness';
import {
  autoImportTarget,
  buildFillRequest,
  chunkFillRequest,
  createStudioState,
  itemsFromFill,
  mappingSheetLines,
  mergeProposal,
  reduce,
  scoreProposal,
  tablePlanFromProposal,
  type StudioState,
} from '@mms/studio-model';

const AT = '2026-11-24T10:00:00.000Z';
const TARGET = [
  'Structure,Field,Type,Length,Importance,Key',
  'General,BUKRS,Text,4,mandatory,X',
  'General,ANLN1,Text,12,mandatory,X',
  'General,AKTIV,Date,,,',
  'Valuation,BUKRS,Text,4,mandatory,X',
].join('\n');

function start(sources: [string, string][] = []): StudioState {
  const t = autoImportTarget({ name: 'target.csv', content: TARGET }, 'Fixed Asset');
  if (!t.ok) throw new Error('target');
  let s = createStudioState({ id: 'p', name: 'Assets', businessEntity: 'Fixed Asset', at: AT });
  for (const [name, text] of sources) {
    const i = importCsv(text, { fileName: `${name}.csv` });
    if (!i.ok) throw new Error('source');
    s = reduce(s, { type: 'sourceAdded', imported: i.value, at: AT });
  }
  return reduce(s, { type: 'targetLoaded', target: t.value.target, at: AT });
}
const req = () => buildFillRequest(start().project, { entity: 'Fixed Asset', system: 'SAP ECC 6.0', scope: ' Nordics ' })!;

const answer = (r = req()) => ({
  rows: r.fieldList.map((row) => ({
    id: row.id,
    kind: 'direct' as const,
    sources: [{ table: 'ANLA', field: row.field }],
    confidence: 'high' as const,
    comments: `From ANLA ${row.field}.`,
  })),
  tables: [{ table: 'ANLA', description: 'Asset master record segment' }],
});

describe('M27 the request is the Field List', () => {
  it('M27-01 one row per target field in Field List order, with ids, and no data', () => {
    const r = req();
    expect(r.fieldList.map((x) => `${x.sheet}.${x.field}`)).toEqual(['General.BUKRS', 'General.ANLN1', 'General.AKTIV', 'Valuation.BUKRS']);
    expect(r.fieldList.map((x) => x.id)).toEqual(['r1', 'r2', 'r3', 'r4']);
    expect(r.fieldList[0]).toMatchObject({ description: 'BUKRS', importance: 'mandatory', length: 4 });
    expect(r.scope).toBe('Nordics');
    expect(buildPayload('fill-field-list', r).ok).toBe(true);
  });

  it('M27-02 no request without a target', () => {
    const empty = createStudioState({ id: 'p', name: 'x', businessEntity: 'y', at: AT });
    expect(buildFillRequest(empty.project, { entity: 'e', system: 's' })).toBeUndefined();
  });

  it('M27-03 chunks hold at most the size, keep everything, and each is complete on its own', () => {
    const c = chunkFillRequest(req(), 3);
    expect(c.map((x) => x.fieldList.length)).toEqual([3, 1]);
    expect(c.every((x) => x.entity === 'Fixed Asset' && x.target.length > 0)).toBe(true);
  });
});

describe('M27 answers become the filled Field List', () => {
  it('M27-04 an answer becomes proposal items keyed by sheet and SAP field', () => {
    const r = req();
    const read = itemsFromFill(answer(r), r);
    expect(read.ok && read.items.map((i) => `${i.sheet}.${i.field}=${i.sources[0]!.table}.${i.sources[0]!.field}`)).toEqual([
      'General.BUKRS=ANLA.BUKRS',
      'General.ANLN1=ANLA.ANLN1',
      'General.AKTIV=ANLA.AKTIV',
      'Valuation.BUKRS=ANLA.BUKRS',
    ]);
  });

  it('M27-05 an answer for a row that was not asked, or the wrong shape, is refused', () => {
    const r = req();
    const bad = { ...answer(r), rows: [{ ...answer(r).rows[0]!, id: 'r99' }] };
    expect(itemsFromFill(bad, r).ok).toBe(false);
    expect(itemsFromFill({ rows: 'x' }, r).ok).toBe(false);
  });

  it('M27-06 chunks merge, and a later answer replaces an earlier one for the same row', () => {
    const r = req();
    const [a, b] = chunkFillRequest(r, 2);
    const first = itemsFromFill(answer(a!), a!);
    const second = itemsFromFill(answer(b!), b!);
    if (!first.ok || !second.ok) throw new Error('read');
    let p = mergeProposal(undefined, first.items, AT);
    expect(p.items).toHaveLength(2);
    p = mergeProposal(p, second.items, AT);
    expect(p.items).toHaveLength(4);
    p = mergeProposal(p, [{ ...first.items[0]!, sources: [{ table: 'ANLB', field: 'BUKRS' }] }], AT);
    expect(p.items).toHaveLength(4);
    expect(p.items.find((i) => i.sheet === 'General' && i.field === 'BUKRS')!.sources[0]!.table).toBe('ANLB');
  });

  it('M27-07 the table list falls out of the answers: tables, fields to extract, sheets they feed', () => {
    const r = req();
    const read = itemsFromFill(answer(r), r);
    if (!read.ok) throw new Error('read');
    const plan = tablePlanFromProposal({ origin: 'claude', createdAt: AT, items: read.items }, new Map([['ANLA', 'Asset master record segment']]), AT);
    expect(plan.tables).toHaveLength(1);
    expect(plan.tables[0]).toMatchObject({ table: 'ANLA', description: 'Asset master record segment', usedBy: ['General', 'Valuation'] });
    expect(plan.tables[0]!.fieldsToExtract.sort()).toEqual(['AKTIV', 'ANLN1', 'BUKRS']);
  });

  it('M27-08 the filled Field List rows carry Table, Field and the comment', () => {
    const s = start();
    const r = req();
    const read = itemsFromFill(answer(r), r);
    if (!read.ok) throw new Error('read');
    const p = { origin: 'claude' as const, createdAt: AT, items: read.items };
    const lines = mappingSheetLines(s.project, p, scoreProposal(s.project, p));
    expect(lines[0]!.row).toMatchObject({ 'Sheet Name': 'General', 'SAP Field': 'BUKRS', Table: 'ANLA', Field: 'BUKRS' });
    expect(String(lines[0]!.row['Comments'])).toContain('From ANLA BUKRS.');
  });
});

describe('M27 confidence without loaded tables', () => {
  const p = (confidence: 'high' | 'medium' | 'low') => ({
    origin: 'claude' as const,
    createdAt: AT,
    items: [{ sheet: 'General', field: 'BUKRS', kind: 'direct' as const, confidence, sources: [{ table: 'ANLA', field: 'BUKRS' }], rationale: 'x' }],
  });

  it('M27-09 unverified: Claude high is green, medium yellow, low red, with an honest reason; nothing can be applied yet', () => {
    const s = start();
    const bands = (['high', 'medium', 'low'] as const).map((c) => scoreProposal(s.project, p(c))[0]!);
    expect(bands.map((b) => b.band)).toEqual(['green', 'yellow', 'red']);
    expect(bands[0]!.reasons.join(' ')).toContain('Not checked against your tables yet');
    expect(bands[0]!.apply).toBeUndefined();
  });

  it('M27-10 a loaded table that lacks the field is red; one that has it is checked normally', () => {
    const missing = scoreProposal(start([['ANLA', 'ANLN1\n1\n']]).project, p('high'))[0]!;
    expect(missing.band).toBe('red');
    expect(missing.reasons.join(' ')).toContain("not in that table's structure");
    const ok = scoreProposal(start([['ANLA', 'BUKRS\n1000\n']]).project, p('high'))[0]!;
    expect(ok.reasons.join(' ')).toContain('Source field exists');
    expect(ok.apply).toBeDefined();
  });

  it('M27-11 the dictionary checks a table that is not loaded: field there is fine, field absent is red', () => {
    const d = importFieldDictionary(
      ['TABNAME,FIELDNAME,AS4LOCAL,AS4VERS,POSITION,KEYFLAG,MANDATORY,ROLLNAME,CHECKTABLE,ADMINFIELD,INTTYPE,INTLEN,REFTABLE', 'ANLA,BUKRS,A,0,1,X,,BUKRS,T001,0,C,4,'].join('\n'),
    );
    if (!d.ok) throw new Error('dict');
    const s = start();
    expect(scoreProposal(s.project, p('high'), { dictionary: d.value.dictionary })[0]!.reasons.join(' ')).toContain('in the dictionary');
    const nope = { ...p('high'), items: [{ ...p('high').items[0]!, sources: [{ table: 'ANLA', field: 'NOPE' }] }] };
    expect(scoreProposal(s.project, nope, { dictionary: d.value.dictionary })[0]!.band).toBe('red');
  });

  it('M27-12 constant, derived and none are grey and keep their comment', () => {
    const s = start();
    const items = (['constant', 'derived', 'none'] as const).map((kind) => ({ sheet: 'General', field: 'AKTIV', kind, sources: [], rationale: 'Set by the project.' }));
    const scored = scoreProposal(s.project, { origin: 'claude', createdAt: AT, items });
    expect(scored.map((x) => x.band)).toEqual(['na', 'na', 'na']);
    expect(scored[0]!.reasons[0]).toBe('Set by the project.');
  });
});

describe('M27 harness checks', () => {
  const input: FillFieldListInput = { entity: 'e', system: 's', target: 't', fieldList: [{ id: 'r1', sheet: 'S', description: 'A', field: 'A' }, { id: 'r2', sheet: 'S', description: 'B', field: 'B' }] };
  const row = (id: string, kind: FillFieldListOutput['rows'][number]['kind'], sources: { table: string; field: string }[], comments = '') => ({ id, kind, sources, confidence: 'high' as const, comments });
  const tables = [{ table: 'ANLA', description: 'x' }];

  it('M27-13 mechanical checks: every row once, sources described, direct has one, none has none, constants explain themselves', () => {
    expect(checkFillFieldList(input, { rows: [row('r1', 'direct', [{ table: 'ANLA', field: 'X' }]), row('r2', 'none', [], 'No source.')], tables })).toEqual([]);
    const bad = checkFillFieldList(input, {
      rows: [row('r1', 'direct', [{ table: 'ZZZ', field: 'X' }]), row('r1', 'constant', []), row('r9', 'none', [{ table: 'ANLA', field: 'Y' }])],
      tables,
    }).join(' ');
    expect(bad).toContain('not in the tables list');
    expect(bad).toContain('more than once');
    expect(bad).toContain('needs a comment');
    expect(bad).toContain('not a row');
    expect(bad).toContain('kind none but names sources');
    expect(bad).toContain('No answer for: r2');
  });

  it('M27-14 a missing row is retried with feedback, then accepted', async () => {
    const answers = [
      JSON.stringify({ rows: [row('r1', 'direct', [{ table: 'ANLA', field: 'X' }])], tables }),
      JSON.stringify({ rows: [row('r1', 'direct', [{ table: 'ANLA', field: 'X' }]), row('r2', 'none', [], 'No source.')], tables }),
    ];
    const prompts: string[] = [];
    const r = await runJob('fill-field-list', input, { runner: async (q) => (prompts.push(q), answers.shift()!), loadPrompt: () => 'P {{payload}} {{outputSchema}}' });
    expect(r.status).toBe('ok');
    expect(prompts[1]).toContain('No answer for: r2');
  });
});
