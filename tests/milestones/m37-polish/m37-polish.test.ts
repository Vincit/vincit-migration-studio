import { describe, expect, it } from 'vitest';
import { importCsv, importFieldDictionaryRows, type ImportedSource } from '@mms/file-import';
import { autoImportTarget, buildFillRequest, createStudioState, itemsFromFill, mergeProposal, reduce, tablePlanFromProposal, type StudioState } from '@mms/studio-model';

const AT = '2026-11-26T15:00:00.000Z';
const csv = (fileName: string, text: string): ImportedSource => {
  const r = importCsv(text, { fileName });
  if (!r.ok) throw new Error('csv');
  return r.value;
};

function withTables(): StudioState {
  const t = autoImportTarget({ name: 't.csv', content: 'Structure,Field,Type,Length,Importance,Key\nGeneral,ANLN1,Text,12,mandatory,X' }, 'Fixed Asset');
  if (!t.ok) throw new Error('target');
  let s = reduce(createStudioState({ id: 'p', name: 'A', businessEntity: 'Fixed Asset', at: AT }), { type: 'targetLoaded', target: t.value.target, at: AT });
  const r = buildFillRequest(s.project, { entity: 'Fixed Asset', system: 'SAP' })!;
  const read = itemsFromFill(
    { rows: r.fieldList.map((row) => ({ id: row.id, kind: 'direct' as const, sources: [{ table: 'ANLA', field: 'ANLN1' }], confidence: 'high' as const, comments: 'x' })), tables: [] },
    r,
  );
  if (!read.ok) throw new Error('answer');
  const proposal = mergeProposal(undefined, read.items, AT);
  s = reduce(s, { type: 'proposalSet', proposal });
  s = reduce(s, { type: 'tablePlanSet', plan: tablePlanFromProposal(proposal, new Map(), AT) });
  s = reduce(s, { type: 'suggestionsFinalized', at: AT });
  const d = importFieldDictionaryRows([['Table', 'Field', 'Position', 'Key', 'Length', 'Description'], ['ANLA', 'ANLN1', '1', 'X', '12', 'Main Asset Number']]);
  if (!d.ok) throw new Error('dict');
  s = reduce(s, { type: 'dictionaryLoaded', dictionary: d.value.dictionary, diagnostics: [], at: AT });
  return reduce(s, { type: 'structureApplied', at: AT });
}

/** One workbook whose two sheets are both named like the same table. */
function twoSheets(): ImportedSource {
  const a = csv('ANLA.csv', 'ANLN1\n1\n');
  const b = csv('ANLA_20261105.csv', 'ANLN1\n2\n3\n');
  const bId = (id: string) => `${id}-second`;
  return {
    source: {
      ...a.source,
      datasets: [...a.source.datasets, ...b.source.datasets.map((d) => ({ ...d, id: bId(d.id as string) as typeof d.id }))],
    },
    rows: [...a.rows, ...b.rows.map((r) => ({ ...r, datasetId: bId(r.datasetId as string) as typeof r.datasetId }))],
    diagnostics: [],
  };
}

describe('M37 polish', () => {
  it('M37-01 two sheets for one table: the first attaches, the second waits in the unmatched list with the reason', () => {
    const after = reduce(withTables(), { type: 'filesAttached', imported: twoSheets(), at: AT });
    expect(after.data['ds-struct-ANLA']!.rows).toEqual([['1']]);
    expect(after.unmatched).toHaveLength(1);
    expect(after.unmatched[0]!.reason).toMatch(/another sheet/i);
  });

  it('M37-02 the waiting sheet can still be assigned by hand, which replaces the first', () => {
    const one = reduce(withTables(), { type: 'filesAttached', imported: twoSheets(), at: AT });
    const two = reduce(one, { type: 'fileAssigned', key: one.unmatched[0]!.key, datasetId: 'ds-struct-ANLA', at: AT });
    expect(two.data['ds-struct-ANLA']!.rows).toEqual([['2'], ['3']]);
    expect(two.unmatched).toEqual([]);
  });

  it('M37-03 one sheet per table attaches as before', () => {
    const after = reduce(withTables(), { type: 'filesAttached', imported: csv('ANLA.csv', 'ANLN1\n9\n'), at: AT });
    expect(after.data['ds-struct-ANLA']!.rows).toEqual([['9']]);
    expect(after.unmatched).toEqual([]);
  });
});

import { runJob } from '@mms/ai-harness';
describe('M37 cancel reaches the bridge', () => {
  const input = {
    entity: 'Fixed Asset',
    system: 's',
    question: 'q',
    history: [],
    scope: { sheet: 'General' },
    target: { name: 'T', sheets: [{ name: 'General', fields: [{ name: 'A' }] }] },
    sourceTables: [{ table: 'ANLA', fields: [{ name: 'X' }] }],
    current: [],
  };

  it('M37-04 the runner gets the signal, and an aborted run stops retrying instead of asking again', async () => {
    const ac = new AbortController();
    let calls = 0;
    let seen: unknown;
    const r = runJob('map-assist', input, {
      loadPrompt: () => '{{payload}}{{outputSchema}}',
      signal: ac.signal,
      runner: async (_p, signal) => {
        calls++;
        seen = signal;
        ac.abort();
        return 'not json';
      },
    });
    await expect(r).rejects.toThrow(/cancel/i);
    expect(calls).toBe(1);
    expect(seen).toBe(ac.signal);
  });

  it('M37-05 a run that is not cancelled still retries as before', async () => {
    let calls = 0;
    const r = await runJob('map-assist', input, {
      loadPrompt: () => '{{payload}}{{outputSchema}}',
      maxRetries: 1,
      runner: async () => {
        calls++;
        return 'not json';
      },
    });
    expect(calls).toBe(2);
    expect(r.status).toBe('needs-review');
  });
});

import { applyCard, validateChanges as _v } from '@mms/studio-model';
describe('M37 review fixes', () => {
  it('M37-06 an undo snapshot brings back the rows and attached files together with the project', () => {
    let s = withTables();
    s = reduce(s, { type: 'filesAttached', imported: csv('ANLA.csv', 'ANLN1\n1\n2\n'), at: AT });
    const snap = { project: s.project, data: s.data, attached: s.attached };
    // Something removes the rows and the project changes (a rebuild).
    const gone = { ...s, data: {}, attached: {} };
    const back = reduce(gone, { type: 'undoRestored', ...snap, at: AT });
    expect(back.data['ds-struct-ANLA']!.rows).toEqual([['1'], ['2']]);
    expect(back.attached['ds-struct-ANLA']).toBeDefined();
    expect(back.project).toEqual(s.project);
  });

  it('M37-07 a card made for an unmapped field is not applied after the user mapped it by hand', () => {
    const s = withTables();
    const st = s.project.targetDefinition!.structures[0]!;
    const f = st.fields[0]!;
    const { cards } = _v(s, { structureId: st.id as string, fieldId: f.id as string }, 'q', [
      { sheet: st.displayName, field: f.technicalName ?? f.displayName, action: 'setConstant', constantText: 'X', why: 'w' },
    ]);
    expect(cards).toHaveLength(1);
    const handMade = applyCard(s.project, { ...cards[0]!, constantText: 'MINE' }, AT).project;
    const r = applyCard(handMade, cards[0]!, AT);
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/changed since/i);
    // Untouched field: still applies.
    expect(applyCard(s.project, cards[0]!, AT).ok).toBe(true);
  });
});

import { isBridgeCommand } from '../../../apps/cli-bridge/src/control.js';
describe('M37 bridge check', () => {
  it('M37-08 only start.mjs run from the bridge folder counts as the bridge', () => {
    expect(isBridgeCommand('node start.mjs\nn/Users/x/ws/app/apps/cli-bridge')).toBe(true);
    expect(isBridgeCommand('node start.mjs')).toBe(false);
    expect(isBridgeCommand('some-db --dir /tmp/cli-bridge')).toBe(false);
    expect(isBridgeCommand('node other.mjs\nn/Users/x/apps/cli-bridge')).toBe(false);
  });
});
