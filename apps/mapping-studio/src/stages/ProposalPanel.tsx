import {
  Button,
  MessageBar,
  MessageBarBody,
  Spinner,
  Text,
  makeStyles,
  tokens,
} from '@fluentui/react-components';
import { toXlsx, type XlsxSheet } from '@mms/file-export';
import {
  MAPPING_SHEET_COLUMNS,
  MAPPING_SHEET_HELP,
  TABLE_PLAN_COLUMNS,
  buildGraph,
  buildProposeRequest,
  mappingSheetRows,
  memoryEvidence,
  proposalFromMemory,
  proposalCounts,
  tablePlanToRows,
  proposalFromClaude,
  scoreProposal,
  type Band,
} from '@mms/studio-model';
import { useEffect, useMemo, useState } from 'react';
import { BandChip } from '../components/confidence';
import { Section } from '../components/common';
import { UploadZone } from '../components/UploadZone';
import { useStudio } from '../context';
import { useMemory } from '../memory';
import { bridgeAvailable, previewProposeMapping, runProposeMapping, type BridgePreview } from '../lib/bridge';
import { readMappingSheetFile } from '../lib/files';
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

  const { stores, remember, error: memoryError } = useMemory();
  const entity = state.project.businessEntity || state.project.name;
  const proposal = state.proposal;
  const scored = useMemo(
    () =>
      proposal
        ? scoreProposal(state.project, proposal, {
            plan: state.tablePlan,
            dictionary: state.dictionary,
            memory: (item) => memoryEvidence(stores, entity, item),
          })
        : [],
    [proposal, state.project, state.tablePlan, state.dictionary, stores, entity],
  );
  const graph = useMemo(() => buildGraph([stores.customer, stores.general]), [stores]);
  const remembered = stores.customer.decisions.length + stores.general.decisions.length;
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

  const suggestFromMemory = () => {
    const p = proposalFromMemory(stores, state.project, entity, new Date().toISOString());
    if (p.items.length === 0) {
      setMessage({ intent: 'info', text: 'Nothing in the memory fits these target fields and loaded tables yet.' });
      return;
    }
    send({ type: 'proposalSet', proposal: p });
    setMessage({ intent: 'info', text: `${p.items.length} fields suggested from what you approved before.` });
  };
  const doRemember = async () => {
    const r = await remember();
    if (r) setMessage({ intent: 'info', text: `Remembered ${r.learned} approved mappings${r.skipped > 0 ? `, ${r.skipped} skipped (constants, JavaScript or no source)` : ''}.` });
  };

  const [warnings, setWarnings] = useState<string[]>([]);
  const onUpload = async (files: File[]) => {
    const f = files[0];
    if (!f) return;
    const r = await readMappingSheetFile(f, state.project, new Date().toISOString());
    if (r.ok) {
      send({ type: 'proposalSet', proposal: r.proposal });
      setWarnings(r.warnings);
      setMessage({
        intent: r.warnings.length > 0 ? 'warning' : 'info',
        text: `Read ${r.filled} mapped fields from "${f.name}".${r.warnings.length > 0 ? ` ${r.warnings.length} rows were skipped, see below.` : ''}`,
      });
    } else {
      setWarnings([]);
      setMessage({ intent: 'error', text: r.error });
    }
  };

  const downloadSheet = () => {
    const header = [...MAPPING_SHEET_COLUMNS];
    const rows = mappingSheetRows(state.project, proposal, scored).map((r) => header.map((h) => String(r[h] ?? '')));
    const sheets: XlsxSheet[] = [
      { name: 'Mapping', header, rows },
      { name: 'Read me', header: ['How to use'], rows: MAPPING_SHEET_HELP.map((t) => [t]) },
    ];
    if (state.tablePlan) {
      const h = [...TABLE_PLAN_COLUMNS];
      sheets.push({
        name: 'Source tables',
        header: h,
        rows: tablePlanToRows(state.tablePlan).map((r) => h.map((c) => String(r[c] ?? ''))),
      });
    }
    const out = toXlsx(sheets);
    if (out.ok) downloadFile('Mapping_Sheet.xlsx', out.value.bytes, MIME['xlsx']!);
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
      <div className={s.row}>
        <Button onClick={downloadSheet} disabled={!state.project.targetDefinition} data-testid="sheet-download">
          Download mapping sheet (Excel)
        </Button>
        <Text size={200} className={s.muted}>
          A copy of the Field List with Table and Field columns. Fill it in Excel and upload it back below.
        </Text>
      </div>
      <div className={s.row}>
        <Button onClick={suggestFromMemory} disabled={!ready || remembered === 0} data-testid="memory-suggest">
          Suggest from memory
        </Button>
        <Button onClick={() => void doRemember()} data-testid="memory-remember">
          Remember approved mappings
        </Button>
        <Text size={200} className={s.muted} data-testid="memory-summary">
          Memory: {stores.customer.decisions.length} customer and {stores.general.decisions.length} general decisions
          ({graph.nodes.length} nodes, {graph.edges.length} links).
        </Text>
      </div>
      {memoryError && (
        <MessageBar intent="warning">
          <MessageBarBody>The memory was not saved: {memoryError}</MessageBarBody>
        </MessageBar>
      )}
      <UploadZone
        label="Upload mapping sheet"
        expects="The mapping sheet you downloaded, filled in (.xlsx or .csv), or a proposal .json. Rows are matched by Sheet Name and Target Field."
        accept=".xlsx,.csv,.json"
        onFiles={(f) => void onUpload(f)}
        testId="proposal-file-input"
      />
      {message && (
        <MessageBar intent={message.intent} data-testid="proposal-message">
          <MessageBarBody>{message.text}</MessageBarBody>
        </MessageBar>
      )}
      {warnings.length > 0 && (
        <ul data-testid="sheet-warnings">
          {warnings.slice(0, 30).map((w) => (
            <li key={w}>{w}</li>
          ))}
          {warnings.length > 30 && <li>and {warnings.length - 30} more.</li>}
        </ul>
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
            {proposal.origin === 'upload' && (
              <Button
                appearance="primary"
                onClick={() => {
                  send({ type: 'proposalApplied', bands: ['green', 'yellow', 'red'] });
                  send({ type: 'proposalApproved', bands: ['green', 'yellow', 'red'] });
                }}
                data-testid="apply-all-reviewed"
              >
                Apply everything from this sheet
              </Button>
            )}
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
