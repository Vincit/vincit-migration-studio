import { describe, expect, it } from 'vitest';
import { importCsv } from '@mms/file-import';
import {
  checkProposeMapping,
  runJob,
  buildPayload,
  type ProposeMappingInput,
  type ProposeMappingOutput,
} from '@mms/ai-harness';
import {
  applyProposal,
  autoImportTarget,
  buildProposeRequest,
  createStudioState,
  decodeWorkspace,
  encodeWorkspace,
  parseProposalJson,
  proposalCounts,
  proposalFromClaude,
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
    { sheet: 'Profit Center', field: 'Region', kind: 'direct', sources: [{ table: 'CEPC', field: 'Country' }], rationale: 'Country is close to region.' },
    { sheet: 'Profit Center', field: 'Language', kind: 'none', sources: [], rationale: 'No language in the source.' },
    { sheet: 'Company Codes', field: 'Company Code', kind: 'direct', sources: [{ table: 'CEPC_BUKRS', field: 'Company Code' }], rationale: 'Same meaning.' },
  ],
});

describe('M22 confidence from evidence', () => {
  it('M22-01 a same-name, same-type source is green; a weak match is not; no source is N/A', () => {
    const s = start();
    const scored = scoreProposal(s.project, proposal());
    const band = (f: string) => scored.find((x) => x.item.field === f)!.band;
    expect(band('Profit Center')).toBe('green');
    expect(band('Company Code')).toBe('green');
    expect(['yellow', 'red']).toContain(band('Region'));
    expect(band('Language')).toBe('na');
  });

  it('M22-02 a source that is not in the loaded structure is red and says so', () => {
    const s = start();
    const p: Proposal = { ...proposal(), items: [{ sheet: 'Profit Center', field: 'Region', kind: 'direct', sources: [{ table: 'CEPC', field: 'NOPE' }], rationale: 'x' }] };
    const [x] = scoreProposal(s.project, p);
    expect(x!.band).toBe('red');
    expect(x!.reasons.join(' ')).toContain("not in that table's structure");
  });

  it('M22-03 combine, constant and lookup are never green and cannot be applied', () => {
    const s = start();
    const p: Proposal = { ...proposal(), items: [{ sheet: 'Profit Center', field: 'Profit Center', kind: 'combine', sources: [{ table: 'CEPC', field: 'Profit Center' }, { table: 'CEPC', field: 'Country' }], rationale: 'joined' }] };
    const [x] = scoreProposal(s.project, p);
    expect(x!.band).not.toBe('green');
    expect(x!.apply).toBeUndefined();
  });

  it('M22-04 an unknown target field is red', () => {
    const s = start();
    const p: Proposal = { ...proposal(), items: [{ sheet: 'Nope', field: 'X', kind: 'none', sources: [], rationale: '' }] };
    expect(scoreProposal(s.project, p)[0]!.band).toBe('red');
  });

  it('M22-05 counts include target fields the proposal never mentions', () => {
    const s = start();
    const p: Proposal = { ...proposal(), items: proposal().items.slice(0, 2) };
    const c = proposalCounts(s.project, scoreProposal(s.project, p));
    expect(c.total).toBe(4);
    expect(c.unanswered).toBe(2);
  });
});

describe('M22 apply and approve', () => {
  it('M22-06 applying green creates needsReview direct mappings; approving makes them mapped', () => {
    let s = reduce(start(), { type: 'proposalSet', proposal: proposal() });
    s = reduce(s, { type: 'proposalApplied', bands: ['green'], at: AT });
    const ms = s.project.mappingDefinition.mappings;
    expect(ms).toHaveLength(2);
    expect(ms.every((m) => m.mappingType === 'direct' && m.status === 'needsReview')).toBe(true);
    s = reduce(s, { type: 'proposalApproved', bands: ['green'], at: AT });
    expect(s.project.mappingDefinition.mappings.every((m) => m.status === 'mapped')).toBe(true);
  });

  it('M22-07 an existing mapping is never overwritten', () => {
    let s = reduce(start(), { type: 'proposalSet', proposal: proposal() });
    s = reduce(s, { type: 'proposalApplied', bands: ['green'], at: AT });
    const before = s.project.mappingDefinition.mappings;
    const scored = scoreProposal(s.project, s.proposal!);
    const r = applyProposal(s.project, scored, ['green'], AT);
    expect(r.applied).toBe(0);
    expect(r.skipped).toBe(2);
    expect(r.project.mappingDefinition.mappings).toEqual(before);
  });

  it('M22-08 nothing is mapped until applied', () => {
    const s = reduce(start(), { type: 'proposalSet', proposal: proposal() });
    expect(s.project.mappingDefinition.mappings).toHaveLength(0);
  });
});

describe('M22 request, files and saving', () => {
  it('M22-09 the request holds structure only and passes the harness payload check', () => {
    const req = buildProposeRequest(start().project, { entity: 'Profit Center', system: 'SAP ECC 6.0' });
    expect(req).toBeDefined();
    expect(req!.sourceTables.map((t) => t.table)).toEqual(['CEPC', 'CEPC_BUKRS']);
    expect(JSON.stringify(req)).not.toContain('P100');
    expect(buildPayload('propose-mapping', req).ok).toBe(true);
  });

  it('M22-10 no request without a target or without sources', () => {
    const empty = createStudioState({ id: 'p', name: 'x', businessEntity: 'y', at: AT });
    expect(buildProposeRequest(empty.project, { entity: 'e', system: 's' })).toBeUndefined();
  });

  it('M22-11 Claude answers and uploaded files are validated', () => {
    expect(proposalFromClaude({ items: proposal().items }, AT).ok).toBe(true);
    expect(proposalFromClaude({ items: [{ sheet: 'a' }] }, AT).ok).toBe(false);
    expect(parseProposalJson(JSON.stringify(proposal())).ok).toBe(true);
    expect(parseProposalJson('nope').ok).toBe(false);
  });

  it('M22-12 the proposal is saved with the project; old projects load without it', () => {
    const s = reduce(start(), { type: 'proposalSet', proposal: proposal() });
    const text = encodeWorkspace({ project: s.project, snapshots: [], dictionary: undefined, proposal: s.proposal, savedAt: AT });
    const back = decodeWorkspace(text);
    expect(back.ok && back.value.proposal).toEqual(proposal());
    const old = decodeWorkspace(encodeWorkspace({ project: s.project, snapshots: [], dictionary: undefined, savedAt: AT }));
    expect(old.ok && old.value.proposal).toBeUndefined();
  });
});

describe('M22 harness checks (guided retries)', () => {
  const input: ProposeMappingInput = {
    entity: 'PC',
    system: 'SAP ECC 6.0',
    target: { name: 'T', sheets: [{ name: 'S', fields: [{ name: 'A' }, { name: 'B' }] }] },
    sourceTables: [{ table: 'CEPC', fields: [{ name: 'X' }, { name: 'Y' }] }],
  };
  const item = (field: string, kind: ProposeMappingOutput['items'][number]['kind'], sources: { table: string; field: string }[]) => ({ sheet: 'S', field, kind, sources, rationale: 'r' });

  it('M22-13 mechanical checks: every field once, sources exist, none has no sources, direct has one', () => {
    const ok: ProposeMappingOutput = { items: [item('A', 'direct', [{ table: 'CEPC', field: 'X' }]), item('B', 'none', [])] };
    expect(checkProposeMapping(input, ok)).toEqual([]);
    const bad: ProposeMappingOutput = { items: [item('A', 'direct', [{ table: 'CEPC', field: 'NOPE' }]), item('A', 'none', [{ table: 'CEPC', field: 'X' }])] };
    const issues = checkProposeMapping(input, bad).join(' ');
    expect(issues).toContain('not in the source structure');
    expect(issues).toContain('more than once');
    expect(issues).toContain('kind none');
    expect(issues).toContain('No answer for: S.B');
  });

  it('M22-14 an answer that misses a field is retried with feedback, then accepted', async () => {
    const answers = [
      JSON.stringify({ items: [item('A', 'direct', [{ table: 'CEPC', field: 'X' }])] }),
      JSON.stringify({ items: [item('A', 'direct', [{ table: 'CEPC', field: 'X' }]), item('B', 'none', [])] }),
    ];
    const prompts: string[] = [];
    const r = await runJob('propose-mapping', input, {
      runner: async (p) => {
        prompts.push(p);
        return answers.shift()!;
      },
      loadPrompt: () => 'P {{payload}} {{outputSchema}}',
    });
    expect(r.status).toBe('ok');
    expect(prompts[1]).toContain('No answer for: S.B');
  });
});
