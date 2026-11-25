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
