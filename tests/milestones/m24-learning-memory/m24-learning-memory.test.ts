import { describe, expect, it } from 'vitest';
import { importCsv } from '@mms/file-import';
import {
  autoImportTarget,
  buildGraph,
  createStudioState,
  decodeMemory,
  emptyMemory,
  encodeMemory,
  learnFromProject,
  memoryEvidence,
  proposalFromMemory,
  reduce,
  scoreProposal,
  suggestFromMemory,
  type MemoryStore,
  type Proposal,
  type StudioState,
} from '@mms/studio-model';

const AT = '2026-11-24T10:00:00.000Z';
const TARGET = [
  'Structure,Field,Type,Length,Importance,Key',
  'Profit Center,Profit Center,Text,10,mandatory,X',
  'Profit Center,Region,Text,,,',
  'Profit Center,ZCUSTOM,Text,,,',
  'Company Codes,Company Code,Text,4,mandatory,X',
].join('\n');

function start(target = TARGET, entity = 'Profit Center', sources: [string, string][] = [['CEPC', 'Profit Center,Country,ZFIELD\nP100,FI,x\n'], ['CEPC_BUKRS', 'Profit Center,Company Code\nP100,FI01\n']]): StudioState {
  const t = autoImportTarget({ name: 'target.csv', content: target }, entity);
  if (!t.ok) throw new Error('target');
  let s = createStudioState({ id: 'p', name: entity, businessEntity: entity, at: AT });
  for (const [name, text] of sources) {
    const i = importCsv(text, { fileName: `${name}.csv` });
    if (!i.ok) throw new Error('source');
    s = reduce(s, { type: 'sourceAdded', imported: i.value, at: AT });
  }
  return reduce(s, { type: 'targetLoaded', target: t.value.target, at: AT });
}

const items: Proposal['items'] = [
  { sheet: 'Profit Center', field: 'Profit Center', kind: 'direct', sources: [{ table: 'CEPC', field: 'Profit Center' }], rationale: 'r' },
  { sheet: 'Profit Center', field: 'Region', kind: 'direct', sources: [{ table: 'CEPC', field: 'Country' }], rationale: 'r' },
  { sheet: 'Profit Center', field: 'ZCUSTOM', kind: 'direct', sources: [{ table: 'CEPC', field: 'ZFIELD' }], rationale: 'r' },
  { sheet: 'Company Codes', field: 'Company Code', kind: 'direct', sources: [{ table: 'CEPC_BUKRS', field: 'Company Code' }], rationale: 'r' },
];

function approved(): StudioState {
  let s = reduce(start(), { type: 'proposalSet', proposal: { origin: 'upload', createdAt: AT, items } });
  s = reduce(s, { type: 'proposalApplied', bands: ['green', 'yellow', 'red'], at: AT });
  return reduce(s, { type: 'proposalApproved', bands: ['green', 'yellow', 'red'], at: AT });
}
const empty = () => ({ customer: emptyMemory('customer'), general: emptyMemory('general') });

describe('M24 learning from approved mappings', () => {
  it('M24-01 only approved mappings are recorded', () => {
    let s = reduce(start(), { type: 'proposalSet', proposal: { origin: 'upload', createdAt: AT, items } });
    s = reduce(s, { type: 'proposalApplied', bands: ['green', 'yellow', 'red'], at: AT });
    const r = learnFromProject(empty(), s.project, 'Profit Center', AT);
    expect(r.learned).toBe(0);
    const a = learnFromProject(empty(), approved().project, 'Profit Center', AT);
    expect(a.learned).toBeGreaterThanOrEqual(3);
    expect(a.customer.decisions.some((d) => d.field === 'Profit Center' && d.sources[0]!.table === 'CEPC')).toBe(true);
  });

  it('M24-02 approving the same decision again raises its count instead of duplicating it', () => {
    const p = approved().project;
    const once = learnFromProject(empty(), p, 'Profit Center', AT);
    const twice = learnFromProject(once, p, 'Profit Center', AT);
    expect(twice.customer.decisions).toHaveLength(once.customer.decisions.length);
    expect(twice.customer.decisions.every((d) => d.count === 2)).toBe(true);
  });

  it('M24-03 the general layer holds no customer namespace (Z and Y) and no notes', () => {
    const r = learnFromProject(empty(), approved().project, 'Profit Center', AT);
    expect(r.customer.decisions.some((d) => d.field === 'ZCUSTOM')).toBe(true);
    expect(r.general.decisions.some((d) => d.field === 'ZCUSTOM')).toBe(false);
    expect(r.general.decisions.some((d) => d.sources.some((x) => x.field === 'ZFIELD'))).toBe(false);
    expect(r.general.decisions.every((d) => d.note === undefined)).toBe(true);
    expect(JSON.stringify(r.general)).not.toContain('P100');
  });

  it('M24-04 constants are not remembered (they hold values)', () => {
    const s = approved();
    const r = learnFromProject(empty(), { ...s.project, mappingDefinition: { ...s.project.mappingDefinition, mappings: s.project.mappingDefinition.mappings.map((m) => ({ ...m, mappingType: 'constant', constant: { datatype: 'string', value: 'secret' }, sourceReferences: [] }) as never) } }, 'Profit Center', AT);
    expect(r.learned).toBe(0);
    expect(JSON.stringify(r)).not.toContain('secret');
  });
});

describe('M24 suggestions from memory', () => {
  const learned = (): { customer: MemoryStore; general: MemoryStore } => {
    const r = learnFromProject(empty(), approved().project, 'Profit Center', AT);
    return { customer: r.customer, general: r.general };
  };

  it('M24-05 an exact match comes first and the customer layer before the general one', () => {
    const m = learned();
    const hits = suggestFromMemory(m, { entity: 'Profit Center', sheet: 'Profit Center', field: 'Profit Center' });
    expect(hits[0]).toMatchObject({ layer: 'customer', match: 'exact' });
    expect(hits.some((h) => h.layer === 'general')).toBe(true);
  });

  it('M24-06 a second entity with the same field name gets the suggestion (match: field)', () => {
    const m = learned();
    const hits = suggestFromMemory(m, { entity: 'Cost Center', sheet: 'Other Sheet', field: 'Profit Center' });
    expect(hits[0]).toMatchObject({ match: 'field' });
  });

  it('M24-07 another customer sees only the general layer, and it still helps', () => {
    const m = learned();
    const other = { customer: emptyMemory('customer'), general: m.general };
    const hits = suggestFromMemory(other, { entity: 'Profit Center', sheet: 'Profit Center', field: 'Profit Center' });
    expect(hits.every((h) => h.layer === 'general')).toBe(true);
    expect(hits.length).toBeGreaterThan(0);
  });

  it('M24-08 a proposal can be built from memory alone, only from sources that exist in the loaded tables', () => {
    const m = learned();
    const fresh = start();
    const p = proposalFromMemory(m, fresh.project, 'Profit Center', AT);
    expect(p.items.map((i) => i.field)).toContain('Profit Center');
    const noSources = start(TARGET, 'Profit Center', [['OTHER', 'A,B\n1,2\n']]);
    expect(proposalFromMemory(m, noSources.project, 'Profit Center', AT).items).toHaveLength(0);
  });

  it('M24-09 memory raises confidence and says why', () => {
    const m = learned();
    const fresh = start();
    const prop: Proposal = { origin: 'upload', createdAt: AT, items: [items[1]!] };
    const without = scoreProposal(fresh.project, prop)[0]!;
    const withMem = scoreProposal(fresh.project, prop, { memory: (i) => memoryEvidence(m, 'Profit Center', i) })[0]!;
    expect(withMem.score).toBeGreaterThan(without.score);
    expect(withMem.reasons.join(' ')).toContain('Approved before');
  });

  it('M24-10 the memory reads as a graph of target and source fields', () => {
    const m = learned();
    const g = buildGraph([m.customer, m.general]);
    expect(g.nodes.some((n) => n.type === 'target')).toBe(true);
    expect(g.nodes.some((n) => n.type === 'source')).toBe(true);
    expect(g.edges.some((e) => e.layer === 'general')).toBe(true);
  });
});

describe('M24 memory files', () => {
  it('M24-11 a memory file round trips; garbage and the wrong shape are refused', () => {
    const r = learnFromProject(empty(), approved().project, 'Profit Center', AT);
    const back = decodeMemory(encodeMemory(r.customer));
    expect(back.ok && back.store).toEqual(r.customer);
    expect(decodeMemory('nope').ok).toBe(false);
    expect(decodeMemory('{"format":"x"}').ok).toBe(false);
  });
});
