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
  applyChange,
  buildMapAssistRequest,
  validateChanges,
  type ChangeCard,
  type ChatScope,
  type MapChange,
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

type CardState = 'pending' | 'applied' | 'skipped';
interface Message {
  role: 'user' | 'assistant';
  text: string;
  cards?: { card: ChangeCard; state: CardState }[];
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

  useEffect(() => {
    let live = true;
    void bridgeAvailable().then((ok) => live && setOnline(ok));
    return () => {
      live = false;
      abort.current?.abort();
    };
  }, []);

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
      const changes = Array.isArray(out?.changes) ? (out!.changes as MapChange[]) : [];
      const { cards, dropped } = validateChanges(state, props.scope, question, changes);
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

  const mark = (mi: number, ci: number | 'all', to: CardState) =>
    setMessages((cur) =>
      cur.map((m, i) =>
        i !== mi || !m.cards
          ? m
          : { ...m, cards: m.cards.map((c, k) => ((ci === 'all' ? c.state === 'pending' : k === ci) ? { ...c, state: to } : c)) },
      ),
    );

  const apply = (mi: number, ci: number) => {
    const card = messages[mi]?.cards?.[ci];
    if (!card || card.state !== 'pending') return;
    send({ type: 'projectEdited', project: applyChange(state.project, card.card, new Date().toISOString()) });
    mark(mi, ci, 'applied');
  };
  const applyAll = (mi: number) => {
    const pending = (messages[mi]?.cards ?? []).filter((c) => c.state === 'pending');
    if (pending.length === 0) return;
    const at = new Date().toISOString();
    send({ type: 'projectEdited', project: pending.reduce((p, c) => applyChange(p, c.card, at), state.project) });
    mark(mi, 'all', 'applied');
  };

  return (
    <details className={s.panel} data-testid="chat-panel">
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
                    <Badge color={c.state === 'applied' ? 'success' : 'informative'}>{c.state === 'applied' ? 'Applied' : 'Skipped'}</Badge>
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
          onChange={(_, d) => setText(d.value)}
          placeholder="Ask about the selected field or structure, for example: where does Region come from?"
          resize="vertical"
          data-testid="chat-input"
          disabled={busy}
        />
        <div className={s.row}>
          <Button appearance="primary" onClick={() => void ask()} disabled={busy || online !== true || !props.scope || text.trim() === ''} data-testid="chat-send">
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
