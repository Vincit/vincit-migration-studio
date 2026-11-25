import {
  Button,
  MessageBar,
  MessageBarBody,
  Text,
  makeStyles,
  tokens,
} from '@fluentui/react-components';
import {
  buildGraph,
  memoryEvidence,
  proposalFromMemory,
  proposalCounts,
  scoreProposal,
  type Band,
} from '@mms/studio-model';
import { useMemo, useState } from 'react';
import { BandChip } from '../components/confidence';
import { Section } from '../components/common';
import { UploadZone } from '../components/UploadZone';
import { useStudio } from '../context';
import { useMemory } from '../memory';
import { readMappingSheetFile } from '../lib/files';
import { mappingSheetWorkbook } from '../lib/sheets';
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
  const [message, setMessage] = useState<{ intent: 'error' | 'warning' | 'info'; text: string } | undefined>();
  const [open, setOpen] = useState<Band | undefined>('yellow');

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
            waitingForStructure: state.proposal?.finalizedAt !== undefined,
          })
        : [],
    [proposal, state.project, state.tablePlan, state.dictionary, stores, entity, state.proposal?.finalizedAt],
  );
  const graph = useMemo(() => buildGraph([stores.customer, stores.general]), [stores]);
  const remembered = stores.customer.decisions.length + stores.general.decisions.length;
  const counts = proposal ? proposalCounts(state.project, scored) : undefined;

  const ready = state.project.targetDefinition !== undefined;

  const lockedNote = 'The suggestions are finalized. Reopen them in Source suggestions to change them.';
  const suggestFromMemory = () => {
    if (state.proposal?.finalizedAt) {
      setMessage({ intent: 'warning', text: lockedNote });
      return;
    }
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
    if (state.proposal?.finalizedAt) {
      setMessage({ intent: 'warning', text: lockedNote });
      return;
    }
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
    const out = mappingSheetWorkbook(state.project, proposal, scored, state.tablePlan);
    if (out.ok) downloadFile('Mapping_Sheet.xlsx', out.value.bytes, MIME['xlsx']!);
  };

  return (
    <Section
      title="Proposed mapping"
      hint="The Field List with a source Table and Field per target field, from Claude or your own sheet. Confidence is checked here against your real structures once you load them. Nothing is mapped until you apply it, and applied rows still need your approval."
    >
      {!state.proposal && (
        <MessageBar intent="info" data-testid="proposal-needs-inputs">
          <MessageBarBody>
            Nothing proposed yet. Fill the Field List with Claude in step 2 Tables, or upload a mapping sheet below.
          </MessageBarBody>
        </MessageBar>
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
