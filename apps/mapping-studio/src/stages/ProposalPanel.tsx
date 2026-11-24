import {
  Button,
  MessageBar,
  MessageBarBody,
  Spinner,
  Text,
  makeStyles,
  tokens,
} from '@fluentui/react-components';
import {
  buildProposeRequest,
  parseProposalJson,
  proposalCounts,
  proposalFromClaude,
  scoreProposal,
  type Band,
} from '@mms/studio-model';
import { useEffect, useMemo, useState } from 'react';
import { BandChip } from '../components/confidence';
import { Section } from '../components/common';
import { UploadZone } from '../components/UploadZone';
import { useStudio } from '../context';
import { bridgeAvailable, previewProposeMapping, runProposeMapping, type BridgePreview } from '../lib/bridge';
import { MIME, downloadFile } from '../lib/storage';

const useStyles = makeStyles({
  card: {
    backgroundColor: tokens.colorNeutralBackground1,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusMedium,
    padding: tokens.spacingVerticalM,
    display: 'flex',
    flexDirection: 'column',
    gap: tokens.spacingVerticalS,
  },
  row: { display: 'flex', alignItems: 'center', gap: tokens.spacingHorizontalM, flexWrap: 'wrap' },
  muted: { color: tokens.colorNeutralForeground3 },
  pre: {
    maxHeight: '240px',
    overflow: 'auto',
    fontSize: tokens.fontSizeBase200,
    backgroundColor: tokens.colorNeutralBackground3,
    padding: tokens.spacingVerticalS,
    borderRadius: tokens.borderRadiusMedium,
  },
});

const ORDER: Band[] = ['green', 'yellow', 'red', 'na'];

/** Proposed mapping: Claude (structure only) or an uploaded file. Confidence comes from local evidence. */
export function ProposalPanel() {
  const s = useStyles();
  const { state, send } = useStudio();
  const [bridge, setBridge] = useState<boolean | undefined>();
  const [preview, setPreview] = useState<BridgePreview | undefined>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ intent: 'error' | 'warning' | 'info'; text: string } | undefined>();
  const [open, setOpen] = useState<Band | undefined>('yellow');

  useEffect(() => {
    let live = true;
    void bridgeAvailable().then((ok) => live && setBridge(ok));
    return () => {
      live = false;
    };
  }, []);

  const proposal = state.proposal;
  const scored = useMemo(
    () =>
      proposal
        ? scoreProposal(state.project, proposal, { plan: state.tablePlan, dictionary: state.dictionary })
        : [],
    [proposal, state.project, state.tablePlan, state.dictionary],
  );
  const counts = proposal ? proposalCounts(state.project, scored) : undefined;

  const request = () =>
    buildProposeRequest(state.project, {
      entity: state.project.businessEntity || state.project.name,
      system: 'SAP ECC 6.0',
      plan: state.tablePlan,
    });
  const ready = request() !== undefined;

  const guard = async (fn: () => Promise<void>) => {
    setBusy(true);
    setMessage(undefined);
    try {
      await fn();
    } catch (e) {
      setMessage({ intent: 'error', text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const doPreview = () =>
    guard(async () => {
      const req = request();
      if (!req) return;
      const p = await previewProposeMapping(req);
      if (p.ok) setPreview(p);
      else setMessage({ intent: 'error', text: p.error });
    });

  const doRun = () =>
    guard(async () => {
      const req = request();
      if (!req) return;
      const r = await runProposeMapping(req);
      if (r.status === 'refused') return setMessage({ intent: 'error', text: r.error });
      const parsed = proposalFromClaude(r.output, new Date().toISOString());
      if (!parsed.ok) return setMessage({ intent: 'error', text: `Claude's answer could not be used: ${parsed.error}` });
      send({ type: 'proposalSet', proposal: parsed.proposal });
      setPreview(undefined);
      if (r.status === 'needs-review') setMessage({ intent: 'warning', text: `Check the proposal: ${r.issues.join(' ')}` });
    });

  const onUpload = async (files: File[]) => {
    const f = files[0];
    if (!f) return;
    const r = parseProposalJson(await f.text());
    if (r.ok) {
      send({ type: 'proposalSet', proposal: r.proposal });
      setMessage({ intent: 'info', text: `Read ${r.proposal.items.length} proposals from "${f.name}".` });
    } else setMessage({ intent: 'error', text: r.error });
  };

  return (
    <Section
      title="Proposed mapping"
      hint="Claude proposes where each target field comes from, using only table and field names. Confidence is checked here against your real structures. Nothing is mapped until you apply it, and applied rows still need your approval."
    >
      {!ready ? (
        <MessageBar intent="info" data-testid="proposal-needs-inputs">
          <MessageBarBody>Load the target and at least one source table first.</MessageBarBody>
        </MessageBar>
      ) : (
        <div className={s.card}>
          {bridge === false && (
            <MessageBar intent="info" data-testid="proposal-bridge-off">
              <MessageBarBody>
                The Claude bridge is not running (<code>npm run bridge</code>). You can upload a proposal file below.
              </MessageBarBody>
            </MessageBar>
          )}
          <div className={s.row}>
            <Button disabled={!bridge || busy} onClick={() => void doPreview()} data-testid="proposal-preview">
              Show what will be sent
            </Button>
            <Button
              appearance="primary"
              disabled={!bridge || busy || !preview}
              onClick={() => void doRun()}
              data-testid="proposal-run"
            >
              Propose mapping with Claude
            </Button>
            {busy && <Spinner size="tiny" label="Claude is working, this can take a few minutes" />}
          </div>
          <Text size={200} className={s.muted}>
            Only names, types, lengths and descriptions are sent. Never data.
          </Text>
          {preview && (
            <pre className={s.pre} data-testid="proposal-payload">
              {preview.payloadJson}
            </pre>
          )}
        </div>
      )}
      <UploadZone
        label="Upload proposal"
        expects="A proposal .json (the download from here, or an edited copy). Each item: sheet, field, kind, sources, rationale."
        accept=".json"
        onFiles={(f) => void onUpload(f)}
        testId="proposal-file-input"
      />
      {message && (
        <MessageBar intent={message.intent} data-testid="proposal-message">
          <MessageBarBody>{message.text}</MessageBarBody>
        </MessageBar>
      )}

      {proposal && counts && (
        <div className={s.card} data-testid="proposal-summary">
          <div className={s.row}>
            {ORDER.map((b) => (
              <span key={b} data-testid={`count-${b}`}>
                <BandChip band={b} /> {counts[b]}
              </span>
            ))}
            {counts.unanswered > 0 && <Text className={s.muted}>{counts.unanswered} fields not answered</Text>}
          </div>
          <div className={s.row}>
            <Button
              appearance="primary"
              disabled={counts.green === 0}
              onClick={() => send({ type: 'proposalApplied', bands: ['green'] })}
              data-testid="apply-green"
            >
              Apply green
            </Button>
            <Button
              disabled={counts.yellow === 0}
              onClick={() => send({ type: 'proposalApplied', bands: ['yellow'] })}
              data-testid="apply-yellow"
            >
              Apply yellow for review
            </Button>
            <Button
              onClick={() => send({ type: 'proposalApproved', bands: ['green'] })}
              data-testid="approve-green"
            >
              Approve applied green
            </Button>
            <Button
              onClick={() =>
                downloadFile('mapping-proposal.json', JSON.stringify(proposal, null, 2), MIME['json']!)
              }
              data-testid="proposal-download"
            >
              Download JSON
            </Button>
            <Button onClick={() => send({ type: 'proposalCleared' })}>Clear</Button>
          </div>
          {ORDER.map((b) => {
            const items = scored.filter((x) => x.band === b);
            if (items.length === 0) return null;
            return (
              <div key={b}>
                <Button appearance="transparent" onClick={() => setOpen(open === b ? undefined : b)} data-testid={`band-${b}`}>
                  {open === b ? 'Hide' : 'Show'} {items.length} {b === 'na' ? 'without a source' : b}
                </Button>
                {open === b && (
                  <table data-testid={`band-list-${b}`}>
                    <tbody>
                      {items.map((x) => (
                        <tr key={`${x.item.sheet}.${x.item.field}`}>
                          <td>
                            <BandChip band={x.band} score={x.score} />
                          </td>
                          <td>
                            <strong>
                              {x.item.sheet}.{x.item.field}
                            </strong>
                          </td>
                          <td>{x.item.sources.map((c) => `${c.table}.${c.field}`).join(' + ') || '-'}</td>
                          <td className={s.muted}>
                            {x.item.kind !== 'direct' && x.item.kind !== 'none' ? `${x.item.kind}: ` : ''}
                            {x.reasons.join(' ')}
                            {x.alreadyMapped ? ' Already mapped, will not be overwritten.' : ''}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            );
          })}
        </div>
      )}
    </Section>
  );
}
