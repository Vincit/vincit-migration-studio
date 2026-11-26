import {
  Badge,
  Button,
  MessageBar,
  MessageBarBody,
  Spinner,
  Text,
  Textarea,
  makeStyles,
  tokens,
} from '@fluentui/react-components';
import {
  buildMapAssistRequest,
  mapAssistBlock,
  parseChanges,
  validateChanges,
  type ChangeCard,
  type ChatEntry,
  type ChatScope,
  undoKey,
} from '@mms/studio-model';
import { useEffect, useRef, useState } from 'react';
import { useStudio } from '../context';
import { bridgeAvailable, previewMapAssist, runMapAssist } from '../lib/bridge';

const useStyles = makeStyles({
  panel: {
    backgroundColor: tokens.colorNeutralBackground1,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusMedium,
    marginBottom: tokens.spacingVerticalM,
  },
  summary: {
    display: 'flex',
    gap: tokens.spacingHorizontalM,
    alignItems: 'baseline',
    padding: `${tokens.spacingVerticalS} ${tokens.spacingHorizontalM}`,
    cursor: 'pointer',
  },
  body: {
    display: 'flex',
    flexDirection: 'column',
    gap: tokens.spacingVerticalS,
    padding: tokens.spacingHorizontalM,
    borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  log: { display: 'flex', flexDirection: 'column', gap: tokens.spacingVerticalS, maxHeight: '320px', overflowY: 'auto' },
  user: { alignSelf: 'flex-end', backgroundColor: tokens.colorBrandBackground2, borderRadius: tokens.borderRadiusMedium, padding: tokens.spacingVerticalXS },
  bot: { alignSelf: 'flex-start', padding: tokens.spacingVerticalXS },
  card: {
    display: 'flex',
    alignItems: 'center',
    gap: tokens.spacingHorizontalS,
    flexWrap: 'wrap',
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusMedium,
    padding: tokens.spacingVerticalXS,
    marginTop: tokens.spacingVerticalXS,
  },
  row: { display: 'flex', gap: tokens.spacingHorizontalS, alignItems: 'center', flexWrap: 'wrap' },
  muted: { color: tokens.colorNeutralForeground3 },
  pre: { whiteSpace: 'pre-wrap', fontSize: tokens.fontSizeBase200, maxHeight: '200px', overflow: 'auto', margin: 0 },
});

const describe = (c: ChangeCard): string =>
  c.action === 'remove'
    ? `Remove the mapping of ${c.field}`
    : c.action === 'setDirect'
      ? `${c.field} ← ${c.source?.label ?? ''}`
      : `${c.field} = "${c.constantText ?? ''}"`;

/**
 * Talk to Claude about the selected field or structure. Claude answers and proposes changes as cards; nothing changes
 * until the user applies a card. Only structure and the typed text are sent.
 */
export function MapChat(props: { scope: ChatScope | undefined; scopeLabel: string; onWholeStructure?: (() => void) | undefined }) {
  const s = useStyles();
  const { state, send } = useStudio();
  const [online, setOnline] = useState<boolean | undefined>();
  const [text, setText] = useState('');
  // The conversation lives in the project, so it stays when the user leaves the Map and is saved with the project.
  const messages = state.chat;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [preview, setPreview] = useState<string | undefined>();
  const abort = useRef<AbortController | undefined>(undefined);
  // The answer arrives later; it is checked against the project as it is then, not as it was when the question was sent.
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  });

  const checkBridge = () => void bridgeAvailable().then(setOnline);
  useEffect(() => {
    let live = true;
    void bridgeAvailable().then((ok) => live && setOnline(ok));
    return () => {
      live = false;
      abort.current?.abort();
    };
  }, []);
  const block = props.scope ? mapAssistBlock(state, props.scope) : 'Nothing is selected.';

  const history = messages.slice(-6).map((m) => ({ role: m.role, text: m.text }));
  const request = () =>
    props.scope && text.trim() !== ''
      ? buildMapAssistRequest(state, {
          entity: state.project.businessEntity || state.project.name,
          system: 'the source system',
          question: text.trim(),
          history,
          scope: props.scope,
        })
      : undefined;

  const togglePreview = async () => {
    if (preview !== undefined) return setPreview(undefined);
    const req = request();
    if (!req) return setError('Type a question first, with a structure or field in scope.');
    try {
      const p = await previewMapAssist(req);
      setPreview(p.ok ? p.payloadJson : p.error);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The bridge did not answer.');
    }
  };

  const ask = async () => {
    const req = request();
    if (!req || !props.scope) return;
    setError(undefined);
    setPreview(undefined);
    setBusy(true);
    abort.current = new AbortController();
    const question = text.trim();
    try {
      const r = await runMapAssist(req, abort.current.signal);
      if (r.status === 'refused') {
        setError(r.error);
        return;
      }
      const out = r.output as { reply?: unknown; changes?: unknown } | null;
      const reply = typeof out?.reply === 'string' ? out.reply : '';
      const parsed = parseChanges(out?.changes);
      const checked = validateChanges(stateRef.current, props.scope, question, parsed.changes);
      const cards = checked.cards;
      const dropped = [...parsed.dropped, ...checked.dropped];
      const at = new Date().toISOString();
      const id = crypto.randomUUID();
      const assistant: ChatEntry = {
        id: `${id}-a`,
        role: 'assistant',
        text: reply || 'No answer text.',
        at,
        ...(cards.length > 0 ? { cards: cards.map((card) => ({ card, state: 'pending' as const })) } : {}),
        ...(dropped.length > 0 ? { dropped } : {}),
        ...(r.status === 'needs-review' ? { note: 'The answer did not pass every automatic check. Read it carefully.' } : {}),
      };
      send({
        type: 'chatAppended',
        entries: [{ id: `${id}-q`, role: 'user', text: question, at, scope: props.scopeLabel }, assistant],
      });
      setText('');
    } catch (e) {
      // The typed text stays so nothing is lost. A cancel by the user is not an error.
      setError(abort.current?.signal.aborted ? 'Cancelled. Your question is still in the box.' : e instanceof Error ? e.message : 'The bridge did not answer.');
    } finally {
      setBusy(false);
    }
  };

  const apply = (entry: ChatEntry, cardId: string) => send({ type: 'chatApplied', entryId: entry.id, cardIds: [cardId] });
  const applyAll = (entry: ChatEntry) =>
    send({ type: 'chatApplied', entryId: entry.id, cardIds: (entry.cards ?? []).filter((c) => c.state === 'pending').map((c) => c.card.id) });
  const canUndo = (entry: ChatEntry, cardId: string) => state.chatUndo[undoKey(entry.id, cardId)] !== undefined;

  return (
    <details className={s.panel} data-testid="chat-panel" onToggle={(e) => e.currentTarget.open && checkBridge()}>
      <summary className={s.summary} data-testid="chat-toggle">
        <Text weight="semibold">Ask Claude</Text>
        <Text className={s.muted} data-testid="chat-scope">
          {props.scopeLabel}
        </Text>
      </summary>
      <div className={s.body}>
        {online === false && (
          <MessageBar intent="info" data-testid="chat-offline">
            <MessageBarBody>
              The Claude bridge is not running, so the chat cannot answer. You can still type; nothing is lost.
            </MessageBarBody>
            <Button size="small" onClick={checkBridge} data-testid="chat-recheck">
              Check again
            </Button>
          </MessageBar>
        )}
        {block && (
          <MessageBar intent="info" data-testid="chat-block">
            <MessageBarBody>{block}</MessageBarBody>
          </MessageBar>
        )}
        {error && (
          <MessageBar intent="error" data-testid="chat-error">
            <MessageBarBody>{error}</MessageBarBody>
          </MessageBar>
        )}
        <div className={s.log}>
          {messages.map((m, mi) => (
            <div key={m.id} className={m.role === 'user' ? s.user : s.bot} data-testid={`chat-message-${mi}`}>
              {m.role === 'user' && m.scope && <Text block size={200} className={s.muted}>{m.scope}</Text>}
              <Text block>{m.text}</Text>
              {m.note && <Text className={s.muted}>{m.note}</Text>}
              {m.cards?.map((c, ci) => (
                <div key={c.card.id} className={s.card} data-testid={`chat-card-${ci}`}>
                  <span>{describe(c.card)}</span>
                  <Text className={s.muted}>{c.card.why}</Text>
                  {c.card.replacesApproved && <Badge color="warning">Replaces an approved mapping</Badge>}
                  {c.state === 'pending' ? (
                    <>
                      <Button size="small" appearance="primary" data-testid={`chat-apply-${ci}`} onClick={() => apply(m, c.card.id)}>
                        Apply
                      </Button>
                      <Button size="small" data-testid={`chat-skip-${ci}`} onClick={() => send({ type: 'chatCardSkipped', entryId: m.id, cardId: c.card.id })}>
                        Skip
                      </Button>
                    </>
                  ) : (
                    <>
                      <Badge color={c.state === 'applied' ? 'success' : c.state === 'failed' ? 'danger' : 'informative'}>
                        {c.state === 'applied' ? 'Applied' : c.state === 'failed' ? 'Not applied' : c.state === 'undone' ? 'Undone' : 'Skipped'}
                      </Badge>
                      {c.reason && <Text className={s.muted}>{c.reason}</Text>}
                      {c.state === 'applied' && canUndo(m, c.card.id) && (
                        <Button size="small" data-testid={`chat-undo-${ci}`} onClick={() => send({ type: 'chatUndone', entryId: m.id, cardId: c.card.id })}>
                          Undo
                        </Button>
                      )}
                    </>
                  )}
                </div>
              ))}
              {(m.cards ?? []).filter((c) => c.state === 'pending').length > 1 && (
                <Button size="small" data-testid="chat-apply-all" onClick={() => applyAll(m)}>
                  Apply all
                </Button>
              )}
              {m.dropped && m.dropped.length > 0 && (
                <Text block className={s.muted} data-testid="chat-dropped">
                  Not shown: {m.dropped.join(' ')}
                </Text>
              )}
            </div>
          ))}
        </div>
        <Textarea
          value={text}
          onChange={(_, d) => {
            setText(d.value);
            setPreview(undefined);
          }}
          maxLength={2000}
          placeholder="Ask about the selected field or structure, for example: where does Region come from?"
          resize="vertical"
          data-testid="chat-input"
          disabled={busy}
        />
        <div className={s.row}>
          <Button appearance="primary" onClick={() => void ask()} disabled={busy || online !== true || !props.scope || block !== undefined || text.trim() === ''} data-testid="chat-send">
            {busy ? <Spinner size="tiny" /> : 'Send'}
          </Button>
          {busy && (
            <Button size="small" onClick={() => abort.current?.abort()} data-testid="chat-cancel">
              Cancel
            </Button>
          )}
          <Button size="small" appearance="subtle" onClick={() => void togglePreview()} disabled={online !== true} data-testid="chat-preview-toggle">
            {preview === undefined ? 'Show what will be sent' : 'Hide what will be sent'}
          </Button>
          {props.onWholeStructure && (
            <Button size="small" appearance="subtle" onClick={props.onWholeStructure} data-testid="chat-whole-structure">
              Use the whole structure
            </Button>
          )}
          {messages.length > 0 && (
            <Button size="small" appearance="subtle" onClick={() => send({ type: 'chatCleared' })} data-testid="chat-clear">
              Clear chat
            </Button>
          )}
          <Text className={s.muted}>Only structure and your text are sent, never rows. The chat is saved with the project.</Text>
        </div>
        {preview !== undefined && (
          <pre className={s.pre} data-testid="chat-preview">
            {preview}
          </pre>
        )}
      </div>
    </details>
  );
}
