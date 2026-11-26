import { describe, expect, it } from 'vitest';
import { importFieldDictionaryRows, sourceFromDictionary } from '@mms/file-import';
import {
  autoImportTarget,
  buildMapAssistRequest,
  createStudioState,
  decodeWorkspace,
  encodeWorkspace,
  reduce,
  validateChanges,
  type ChatEntry,
  type StudioState,
} from '@mms/studio-model';

const AT = '2026-11-26T14:00:00.000Z';
function project(): StudioState {
  const t = autoImportTarget(
    { name: 't.csv', content: 'Structure,Field,Type,Length,Importance,Key\nGeneral,Company Code,Text,4,mandatory,X\nGeneral,Asset,Text,12,mandatory,X' },
    'Fixed Asset',
  );
  if (!t.ok) throw new Error('t');
  const d = importFieldDictionaryRows([['Table', 'Field', 'Position', 'Description'], ['ANLA', 'BUKRS', '1', 'Company Code'], ['ANLA', 'ANLN1', '2', 'Asset']]);
  if (!d.ok) throw new Error('d');
  let s = reduce(createStudioState({ id: 'p', name: 'A', businessEntity: 'Fixed Asset', at: AT }), { type: 'targetLoaded', target: t.value.target, at: AT });
  s = reduce(s, { type: 'sourceAdded', imported: sourceFromDictionary(d.value.dictionary), at: AT });
  return s;
}
const ids = (s: StudioState) => {
  const st = s.project.targetDefinition!.structures.find((x) => x.displayName === 'General')!;
  return { structureId: st.id as string, company: st.fields.find((x) => x.displayName === 'Company Code')!.id as string };
};
const mappingOf = (s: StudioState, field: string) => s.project.mappingDefinition.mappings.find((m) => m.targetFieldId === field);

/** One answer with one card, put into the state as the chat panel does. */
function asked(s: StudioState): { s: StudioState; entryId: string; cardId: string } {
  const i = ids(s);
  const { cards } = validateChanges(s, { structureId: i.structureId, fieldId: i.company }, 'company code?', [
    { sheet: 'General', field: 'Company Code', action: 'setDirect', source: { table: 'ANLA', field: 'BUKRS' }, why: 'Same meaning.' },
  ]);
  const entries: ChatEntry[] = [
    { id: 'e1', role: 'user', text: 'Where does Company Code come from?', at: AT, scope: 'Field: Company Code (General)' },
    { id: 'e2', role: 'assistant', text: 'Use BUKRS.', at: AT, cards: cards.map((card) => ({ card, state: 'pending' as const })) },
  ];
  return { s: reduce(s, { type: 'chatAppended', entries }), entryId: 'e2', cardId: cards[0]!.id };
}

describe('M35 chat history', () => {
  it('M35-01 a new project has an empty chat', () => {
    expect(project().chat).toEqual([]);
  });

  it('M35-02 history is saved with the project and comes back on reopen', () => {
    const { s } = asked(project());
    const text = encodeWorkspace({ project: s.project, snapshots: [], dictionary: undefined, chat: s.chat, savedAt: AT });
    const back = decodeWorkspace(text);
    expect(back.ok).toBe(true);
    if (!back.ok) return;
    expect(back.value.chat).toEqual(s.chat);
    const reopened = reduce(createStudioState({ id: 'x', name: 'x', businessEntity: 'x', at: AT }), { type: 'workspaceLoaded', workspace: back.value });
    expect(reopened.chat.map((e) => e.text)).toEqual(['Where does Company Code come from?', 'Use BUKRS.']);
    expect(reopened.chat[1]!.cards?.[0]?.card.field).toBe('Company Code');
  });

  it('M35-03 a project saved without a chat loads unchanged with an empty chat', () => {
    const s = project();
    const text = encodeWorkspace({ project: s.project, snapshots: [], dictionary: undefined, savedAt: AT });
    expect(JSON.parse(text)).not.toHaveProperty('chat');
    const back = decodeWorkspace(text);
    expect(back.ok && back.value.chat).toBeFalsy();
    if (back.ok) expect(reduce(s, { type: 'workspaceLoaded', workspace: back.value }).chat).toEqual([]);
  });

  it('M35-04 a damaged chat entry is refused with a clear message, not half loaded', () => {
    const s = project();
    const doc = JSON.parse(encodeWorkspace({ project: s.project, snapshots: [], dictionary: undefined, savedAt: AT }));
    doc.chat = [{ id: 'e', role: 'robot', text: 'x', at: AT }];
    const back = decodeWorkspace(JSON.stringify(doc));
    expect(back.ok).toBe(false);
    if (!back.ok) expect(back.issues[0]!.code).toBe('WORKSPACE_CHAT_INVALID');
  });

  it('M35-05 applying a card changes the mapping to needs-review and marks the card applied', () => {
    const { s, entryId, cardId } = asked(project());
    const done = reduce(s, { type: 'chatApplied', entryId, cardIds: [cardId], at: AT });
    const i = ids(done);
    expect(mappingOf(done, i.company)?.status).toBe('needsReview');
    expect(done.chat[1]!.cards![0]!.state).toBe('applied');
  });

  it('M35-06 applying the same card again changes nothing more', () => {
    const { s, entryId, cardId } = asked(project());
    const once = reduce(s, { type: 'chatApplied', entryId, cardIds: [cardId], at: AT });
    const twice = reduce(once, { type: 'chatApplied', entryId, cardIds: [cardId], at: AT });
    expect(twice.project.mappingDefinition.mappings.length).toBe(1);
    expect(twice.chat).toEqual(once.chat);
  });

  it('M35-07 skip marks the card skipped and leaves the mapping', () => {
    const { s, entryId, cardId } = asked(project());
    const done = reduce(s, { type: 'chatCardSkipped', entryId, cardId });
    expect(done.chat[1]!.cards![0]!.state).toBe('skipped');
    expect(done.project.mappingDefinition.mappings.length).toBe(0);
  });

  it('M35-08 undo puts back what was there before (nothing)', () => {
    const { s, entryId, cardId } = asked(project());
    const applied = reduce(s, { type: 'chatApplied', entryId, cardIds: [cardId], at: AT });
    const undone = reduce(applied, { type: 'chatUndone', entryId, cardId, at: AT });
    expect(undone.project.mappingDefinition.mappings.length).toBe(0);
    expect(undone.chat[1]!.cards![0]!.state).toBe('undone');
  });

  it('M35-09 undo restores a replaced mapping', () => {
    let s = project();
    const i = ids(s);
    // An earlier mapping (a constant) that the card replaces.
    const first = asked(s);
    s = reduce(first.s, { type: 'chatApplied', entryId: first.entryId, cardIds: [first.cardId], at: AT });
    const before = mappingOf(s, i.company)!;
    const { cards } = validateChanges(s, { structureId: i.structureId, fieldId: i.company }, 'company code?', [
      { sheet: 'General', field: 'Company Code', action: 'setConstant', constantText: '1000', why: 'Fixed.' },
    ]);
    s = reduce(s, { type: 'chatAppended', entries: [{ id: 'e3', role: 'assistant', text: 'Hard-code.', at: AT, cards: cards.map((card) => ({ card, state: 'pending' as const })) }] });
    s = reduce(s, { type: 'chatApplied', entryId: 'e3', cardIds: [cards[0]!.id], at: AT });
    expect(mappingOf(s, i.company)?.mappingType).toBe('constant');
    s = reduce(s, { type: 'chatUndone', entryId: 'e3', cardId: cards[0]!.id, at: AT });
    expect(mappingOf(s, i.company)).toEqual(before);
  });

  it('M35-10 undo is refused when the mapping was edited since', () => {
    const { s, entryId, cardId } = asked(project());
    const applied = reduce(s, { type: 'chatApplied', entryId, cardIds: [cardId], at: AT });
    const i = ids(applied);
    const edited = reduce(applied, { type: 'mappingSaved', mapping: { ...mappingOf(applied, i.company)!, status: 'mapped' }, at: AT });
    const undone = reduce(edited, { type: 'chatUndone', entryId, cardId, at: AT });
    expect(mappingOf(undone, i.company)?.status).toBe('mapped');
    expect(undone.chat[1]!.cards![0]!.state).toBe('applied');
    expect(undone.chat[1]!.cards![0]!.reason).toMatch(/changed since/i);
  });

  it('M35-11 clearing the chat empties it and leaves mappings', () => {
    const { s, entryId, cardId } = asked(project());
    const applied = reduce(s, { type: 'chatApplied', entryId, cardIds: [cardId], at: AT });
    const cleared = reduce(applied, { type: 'chatCleared' });
    expect(cleared.chat).toEqual([]);
    expect(cleared.project.mappingDefinition.mappings.length).toBe(1);
  });

  it('M35-12 the next question carries the last six saved messages, text only', () => {
    let s = project();
    const entries: ChatEntry[] = Array.from({ length: 9 }, (_, n) => ({ id: `m${n}`, role: n % 2 === 0 ? ('user' as const) : ('assistant' as const), text: `t${n}`, at: AT }));
    s = reduce(s, { type: 'chatAppended', entries });
    const i = ids(s);
    const r = buildMapAssistRequest(s, { entity: 'Fixed Asset', system: 's', question: 'q', history: s.chat.slice(-6).map((e) => ({ role: e.role, text: e.text })), scope: { structureId: i.structureId } })!;
    expect(r.history.map((h) => h.text)).toEqual(['t3', 't4', 't5', 't6', 't7', 't8']);
  });

  it('M35-13 the history is capped so the project file stays small', () => {
    let s = project();
    for (let n = 0; n < 5; n++)
      s = reduce(s, { type: 'chatAppended', entries: Array.from({ length: 60 }, (_, k) => ({ id: `${n}-${k}`, role: 'user' as const, text: 'x', at: AT })) });
    expect(s.chat.length).toBe(200);
    expect(s.chat.at(-1)!.id).toBe('4-59');
  });
});
