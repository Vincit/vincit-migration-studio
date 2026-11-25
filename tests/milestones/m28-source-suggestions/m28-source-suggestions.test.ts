import { describe, expect, it } from 'vitest';
import {
  applyCorrections,
  autoImportTarget,
  buildFillRequest,
  createStudioState,
  editSuggestion,
  isUnsure,
  itemsFromFill,
  mergeProposal,
  ProposalSchema,
  reduce,
  STAGE_LABELS,
  targetFieldKeys,
  stageStatuses,
  tablePlanFromProposal,
  tablePlanFromRows,
  type Proposal,
  type StudioState,
} from '@mms/studio-model';

const AT = '2026-11-25T10:00:00.000Z';
const TARGET = [
  'Structure,Field,Type,Length,Importance,Key',
  'General,BUKRS,Text,4,mandatory,X',
  'General,ANLN1,Text,12,mandatory,X',
  'General,AKTIV,Date,,,',
].join('\n');

function start(): StudioState {
  const t = autoImportTarget({ name: 'target.csv', content: TARGET }, 'Fixed Asset');
  if (!t.ok) throw new Error('target');
  const s = createStudioState({ id: 'p', name: 'Assets', businessEntity: 'Fixed Asset', at: AT });
  return reduce(s, { type: 'targetLoaded', target: t.value.target, at: AT });
}

function answered(): Proposal {
  const r = buildFillRequest(start().project, { entity: 'Fixed Asset', system: 'SAP ECC 6.0' })!;
  const read = itemsFromFill(
    {
      rows: r.fieldList.map((row) => ({
        id: row.id,
        kind: 'direct' as const,
        sources: [{ table: 'ANLA', field: row.field }],
        confidence: 'medium' as const,
        comments: `From ANLA ${row.field}.`,
      })),
      tables: [{ table: 'ANLA', description: 'Asset master record segment' }],
    },
    r,
  );
  if (!read.ok) throw new Error('answer');
  return mergeProposal(undefined, read.items, AT);
}

/** As after Fill: the suggestions and the table list Claude's answers produced, with descriptions. */
const withProposal = (): StudioState => {
  const proposal = answered();
  const plan = tablePlanFromProposal(proposal, new Map([['ANLA', 'Asset master record segment']]), AT);
  return reduce(reduce(start(), { type: 'proposalSet', proposal }), { type: 'tablePlanSet', plan });
};
const item = (p: Proposal | undefined, sheet: string, field: string) =>
  p!.items.find((i) => i.sheet === sheet && i.field === field)!;

describe('M28 editing the suggestions', () => {
  it('M28-01 an edit marks the row edited and sets the kind from the number of sources', () => {
    const p = answered();
    const one = editSuggestion(p, 'General', 'ANLN1', [{ table: 'MARA', field: 'MATNR' }]);
    expect(item(one, 'General', 'ANLN1')).toMatchObject({ edited: true, kind: 'direct' });
    const two = editSuggestion(p, 'General', 'ANLN1', [
      { table: 'ANLA', field: 'ANLN1' },
      { table: 'ANLZ', field: 'ANLN1' },
    ]);
    expect(item(two, 'General', 'ANLN1').kind).toBe('combine');
    const none = editSuggestion(p, 'General', 'ANLN1', []);
    expect(item(none, 'General', 'ANLN1')).toMatchObject({ kind: 'none', sources: [], edited: true });
  });

  it('M28-02 asking Claude again never overwrites an edited row', () => {
    const edited = editSuggestion(answered(), 'General', 'ANLN1', [{ table: 'MARA', field: 'MATNR' }]);
    const again = mergeProposal(edited, answered().items, AT);
    expect(item(again, 'General', 'ANLN1').sources).toEqual([{ table: 'MARA', field: 'MATNR' }]);
    expect(item(again, 'General', 'BUKRS').sources).toEqual([{ table: 'ANLA', field: 'BUKRS' }]);
  });

  it('M28-03 an unsure row is one that is not edited and not high confidence', () => {
    const p = editSuggestion(answered(), 'General', 'ANLN1', [{ table: 'ANLA', field: 'ANLN1' }]);
    expect(isUnsure(item(p, 'General', 'BUKRS'))).toBe(true);
    expect(isUnsure(item(p, 'General', 'ANLN1'))).toBe(false);
  });

  it('M28-04 an old proposal without the new fields still loads', () => {
    expect(ProposalSchema.safeParse(answered()).success).toBe(true);
  });
});

describe('M28 uploading corrections', () => {
  it('M28-05 a case-only difference is not a change', () => {
    const base = answered();
    const upload: Proposal = {
      ...base,
      origin: 'upload',
      items: base.items.map((i) => ({ ...i, sources: i.sources.map((s) => ({ table: s.table.toLowerCase(), field: s.field.toLowerCase() })) })),
    };
    const r = applyCorrections(base, upload);
    expect(r.changed).toBe(0);
    expect(r.proposal.items.some((i) => i.edited)).toBe(false);
  });

  it('M28-06 a real change is tagged edited; an unknown row is ignored and reported', () => {
    const base = answered();
    const upload: Proposal = {
      ...base,
      origin: 'upload',
      items: [
        { ...item(base, 'General', 'AKTIV'), sources: [{ table: 'ANLB', field: 'AKTIV' }] },
        { sheet: 'Nope', field: 'X', kind: 'direct', sources: [{ table: 'T', field: 'X' }], rationale: '' },
      ],
    };
    const r = applyCorrections(base, upload);
    expect(r.changed).toBe(1);
    expect(r.ignored).toEqual(['Nope.X']);
    expect(item(r.proposal, 'General', 'AKTIV')).toMatchObject({ edited: true, sources: [{ table: 'ANLB', field: 'AKTIV' }] });
    expect(item(r.proposal, 'General', 'BUKRS').edited).toBeUndefined();
  });
});

describe('M28 finalize and reopen', () => {
  it('M28-07 finalize with no answers does nothing', () => {
    const s = start();
    expect(reduce(s, { type: 'suggestionsFinalized', at: AT })).toBe(s);
  });

  it('M28-08 finalize locks the list and accepts the table list; reopen undoes both', () => {
    const f = reduce(withProposal(), { type: 'suggestionsFinalized', at: AT });
    expect(f.proposal?.finalizedAt).toBe(AT);
    expect(f.tablePlan?.status).toBe('accepted');
    const r = reduce(f, { type: 'suggestionsReopened' });
    expect(r.proposal?.finalizedAt).toBeUndefined();
    expect(r.tablePlan?.status).toBe('proposed');
  });

  it('M28-09 a finalized list refuses edits and corrections', () => {
    const f = reduce(withProposal(), { type: 'suggestionsFinalized', at: AT });
    expect(reduce(f, { type: 'suggestionEdited', sheet: 'General', field: 'BUKRS', sources: [], at: AT })).toBe(f);
    expect(reduce(f, { type: 'suggestionsCorrected', uploaded: answered(), at: AT })).toBe(f);
  });

  it('M28-10 the table list follows an edit', () => {
    const s = reduce(withProposal(), {
      type: 'suggestionEdited',
      sheet: 'General',
      field: 'ANLN1',
      sources: [{ table: 'MARA', field: 'MATNR' }],
      at: AT,
    });
    const names = s.tablePlan!.tables.map((t) => t.table);
    expect(names).toContain('MARA');
    expect(s.tablePlan!.tables.find((t) => t.table === 'ANLA')?.description).toBe('Asset master record segment');
  });
});

describe('M28 the table list reader', () => {
  it('M28-11 a suggestions sheet is refused with a pointer to Upload my corrections', () => {
    const r = tablePlanFromRows(
      [{ 'Sheet Name': 'General', 'Target Field': 'BUKRS', Table: 'ANLA', Field: 'BUKRS' }],
      AT,
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain('Upload my corrections');
  });

  it('M28-12 repeated tables merge, also when the case differs', () => {
    const r = tablePlanFromRows(
      [
        { Table: 'ANLA', Description: '', 'Fields to Extract': 'ANLN1' },
        { Table: 'anla', Description: 'Asset master', 'Fields to Extract': 'BUKRS, ANLN1' },
        { Table: 'ANLA', 'Fields to Extract': 'AKTIV' },
      ],
      AT,
    );
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.plan.tables).toHaveLength(1);
      expect(r.plan.tables[0]).toMatchObject({ table: 'ANLA', description: 'Asset master' });
      expect(r.plan.tables[0]!.fieldsToExtract).toEqual(['ANLN1', 'BUKRS', 'AKTIV']);
    }
  });
});

describe('M28 the stage follows finalize', () => {
  it('M28-13 the stage is called Source suggestions', () => {
    expect(STAGE_LABELS.tables).toBe('Source suggestions');
  });

  it('M28-14 answered but not finalized needs attention; finalized is complete', () => {
    const open = stageStatuses(withProposal()).tables;
    expect(open).toEqual({ state: 'attention', summary: '3 rows answered, finalize the suggestions' });
    const done = stageStatuses(reduce(withProposal(), { type: 'suggestionsFinalized', at: AT })).tables;
    expect(done).toEqual({ state: 'complete', summary: '1 table, finalized' });
  });
});

describe('M28 review fixes', () => {
  it('M28-15 a chunk that arrives during the run is merged into the current state, so edits and finalize survive (review #1)', () => {
    const s0 = withProposal();
    const edited = reduce(s0, { type: 'suggestionEdited', sheet: 'General', field: 'ANLN1', sources: [{ table: 'MARA', field: 'MATNR' }], at: AT });
    const late = answered().items.map((i) => ({ ...i, sources: [{ table: 'LATE', field: i.field }] }));
    const merged = reduce(edited, { type: 'proposalMerged', items: late, descriptions: [['LATE', 'Late table']], at: AT });
    expect(item(merged.proposal, 'General', 'ANLN1').sources).toEqual([{ table: 'MARA', field: 'MATNR' }]);
    expect(item(merged.proposal, 'General', 'BUKRS').sources).toEqual([{ table: 'LATE', field: 'BUKRS' }]);
    const fin = reduce(edited, { type: 'suggestionsFinalized', at: AT });
    expect(reduce(fin, { type: 'proposalMerged', items: late, descriptions: [], at: AT })).toBe(fin);
  });

  it('M28-16 a whole new proposal cannot replace a finalized list (review #2)', () => {
    const fin = reduce(withProposal(), { type: 'suggestionsFinalized', at: AT });
    expect(reduce(fin, { type: 'proposalSet', proposal: { ...answered(), items: [] } })).toBe(fin);
    expect(reduce(fin, { type: 'proposalCleared' })).toBe(fin);
  });

  it('M28-17 corrections never add rows the target lacks, and do add valid rows Claude has not answered (review #4, #6)', () => {
    const known = targetFieldKeys(start().project);
    const base: Proposal = { ...answered(), items: answered().items.filter((i) => i.field !== 'AKTIV') };
    const upload: Proposal = {
      origin: 'upload',
      createdAt: AT,
      finalizedAt: AT,
      items: [
        { sheet: 'General', field: 'AKTIV', kind: 'direct', sources: [{ table: 'ANLB', field: 'AKTIV' }], rationale: '', edited: true },
        { sheet: 'Foo', field: 'BAR', kind: 'direct', sources: [{ table: 'T', field: 'X' }], rationale: '' },
      ],
    };
    const r = applyCorrections(base, upload, known);
    expect(r.ignored).toEqual(['Foo.BAR']);
    expect(item(r.proposal, 'General', 'AKTIV')).toMatchObject({ edited: true, sources: [{ table: 'ANLB', field: 'AKTIV' }] });
    expect(r.proposal.finalizedAt).toBeUndefined();
    const fresh = applyCorrections(undefined, upload, known);
    expect(fresh.proposal.items.map((i) => `${i.sheet}.${i.field}`)).toEqual(['General.AKTIV']);
    expect(fresh.proposal.finalizedAt).toBeUndefined();
    expect(fresh.ignored).toEqual(['Foo.BAR']);
  });

  it('M28-18 editing sources keeps a lookup, constant or derived kind unless the count makes it invalid (review #7)', () => {
    const p = answered();
    const lookup: Proposal = { ...p, items: p.items.map((i) => (i.field === 'ANLN1' ? { ...i, kind: 'lookup' as const } : i)) };
    expect(item(editSuggestion(lookup, 'General', 'ANLN1', [{ table: 'MARA', field: 'MATNR' }]), 'General', 'ANLN1').kind).toBe('lookup');
    expect(item(editSuggestion(lookup, 'General', 'ANLN1', []), 'General', 'ANLN1').kind).toBe('none');
    expect(item(editSuggestion(p, 'General', 'ANLN1', [{ table: 'A', field: 'B' }, { table: 'C', field: 'D' }]), 'General', 'ANLN1').kind).toBe('combine');
  });

  it('M28-19 an old project whose table list was accepted stays complete (review #9a)', () => {
    const proposal = answered();
    const plan = { ...tablePlanFromProposal(proposal, new Map(), AT), status: 'accepted' as const };
    const s = reduce(reduce(start(), { type: 'proposalSet', proposal }), { type: 'tablePlanSet', plan });
    expect(stageStatuses(s).tables.state).toBe('complete');
  });

  it('M28-20 rebuilding the table list keeps what an earlier list knew about each table (review #9b)', () => {
    const proposal = answered();
    const old = tablePlanFromProposal(proposal, new Map([['ANLA', 'Asset']]), AT);
    old.tables[0] = { ...old.tables[0]!, keyFields: ['BUKRS', 'ANLN1'], joinTo: ['ANLZ'], selection: 'Active only' };
    const s = reduce(reduce(start(), { type: 'proposalSet', proposal }), { type: 'tablePlanSet', plan: old });
    const after = reduce(s, { type: 'suggestionEdited', sheet: 'General', field: 'AKTIV', sources: [{ table: 'ANLB', field: 'AKTIV' }], at: AT });
    expect(after.tablePlan!.tables.find((t) => t.table === 'ANLA')).toMatchObject({ keyFields: ['BUKRS', 'ANLN1'], joinTo: ['ANLZ'], selection: 'Active only' });
  });

  it('M28-21 the table list reader also refuses the sheet this app writes (SAP Field header) (review #10)', () => {
    const r = tablePlanFromRows([{ 'Sheet Name': 'General', 'SAP Field': 'BUKRS', Table: 'ANLA', Field: 'BUKRS' }], AT);
    expect(r.ok).toBe(false);
  });
});
