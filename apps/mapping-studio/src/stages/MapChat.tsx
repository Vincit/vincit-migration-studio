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
  applyCard,
  buildMapAssistRequest,
  mapAssistBlock,
  parseChanges,
  validateChanges,
  type ChangeCard,
  type ChatScope,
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

type CardState = 'pending' | 'applied' | 'skipped' | 'failed';
interface Message {
  role: 'user' | 'assistant';
  text: string;
  cards?: { card: ChangeCard; state: CardState; reason?: string }[];
  dropped?: string[];
  note?: string;
}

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
  const [messages, setMessages] = useState<Message[]>([]);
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

  const history = messages.map((m) => ({ role: m.role, text: m.text }));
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
      setMessages((cur) => [
        ...cur,
        { role: 'user', text: question },
        {
          role: 'assistant',
          text: reply || 'No answer text.',
          cards: cards.map((card) => ({ card, state: 'pending' as const })),
          dropped,
          ...(r.status === 'needs-review' ? { note: 'The answer did not pass every automatic check. Read it carefully.' } : {}),
        },
      ]);
      setText('');
    } catch (e) {
      // The typed text stays so nothing is lost.
      setError(e instanceof Error ? e.message : 'The bridge did not answer.');
    } finally {
      setBusy(false);
    }
  };

  const mark = (mi: number, ci: number, to: CardState, reason?: string) =>
    setMessages((cur) =>
      cur.map((m, i) =>
        i !== mi || !m.cards
          ? m
          : { ...m, cards: m.cards.map((c, k) => (k === ci ? { ...c, state: to, ...(reason ? { reason } : {}) } : c)) },
      ),
    );

  // Each card is checked again against the project as it is now; only cards that really changed it are "Applied".
  const applyMany = (mi: number, only?: number) => {
    const cards = messages[mi]?.cards ?? [];
    const at = new Date().toISOString();
    let project = stateRef.current.project;
    const results: { ci: number; ok: boolean; reason?: string }[] = [];
    cards.forEach((c, ci) => {
      if (c.state !== 'pending' || (only !== undefined && only !== ci)) return;
      const r = applyCard(project, c.card, at);
      project = r.project;
      results.push({ ci, ok: r.ok, ...(r.reason ? { reason: r.reason } : {}) });
    });
    if (results.some((r) => r.ok)) send({ type: 'projectEdited', project });
    for (const r of results) mark(mi, r.ci, r.ok ? 'applied' : 'failed', r.reason);
  };
  const apply = (mi: number, ci: number) => applyMany(mi, ci);
  const applyAll = (mi: number) => applyMany(mi);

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
            <div key={mi} className={m.role === 'user' ? s.user : s.bot} data-testid={`chat-message-${mi}`}>
              <Text block>{m.text}</Text>
              {m.note && <Text className={s.muted}>{m.note}</Text>}
              {m.cards?.map((c, ci) => (
                <div key={c.card.id} className={s.card} data-testid={`chat-card-${ci}`}>
                  <span>{describe(c.card)}</span>
                  <Text className={s.muted}>{c.card.why}</Text>
                  {c.card.replacesApproved && <Badge color="warning">Replaces an approved mapping</Badge>}
                  {c.state === 'pending' ? (
                    <>
                      <Button size="small" appearance="primary" data-testid={`chat-apply-${ci}`} onClick={() => apply(mi, ci)}>
                        Apply
                      </Button>
                      <Button size="small" data-testid={`chat-skip-${ci}`} onClick={() => mark(mi, ci, 'skipped')}>
                        Skip
                      </Button>
                    </>
                  ) : (
                    <>
                      <Badge color={c.state === 'applied' ? 'success' : c.state === 'failed' ? 'danger' : 'informative'}>
                        {c.state === 'applied' ? 'Applied' : c.state === 'failed' ? 'Not applied' : 'Skipped'}
                      </Badge>
                      {c.reason && <Text className={s.muted}>{c.reason}</Text>}
                    </>
                  )}
                </div>
              ))}
              {(m.cards ?? []).filter((c) => c.state === 'pending').length > 1 && (
                <Button size="small" data-testid="chat-apply-all" onClick={() => applyAll(mi)}>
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
          <Button size="small" appearance="subtle" onClick={() => void togglePreview()} disabled={online !== true} data-testid="chat-preview-toggle">
            {preview === undefined ? 'Show what will be sent' : 'Hide what will be sent'}
          </Button>
          {props.onWholeStructure && (
            <Button size="small" appearance="subtle" onClick={props.onWholeStructure} data-testid="chat-whole-structure">
              Use the whole structure
            </Button>
          )}
          <Text className={s.muted}>Only structure and your text are sent, never rows.</Text>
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
