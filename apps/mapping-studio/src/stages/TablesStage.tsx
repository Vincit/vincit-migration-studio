import {
  Button,
  Input,
  MessageBar,
  MessageBarBody,
  Spinner,
  Text,
  Textarea,
  makeStyles,
  tokens,
} from '@fluentui/react-components';
import {
  applyCorrections,
  buildFillRequest,
  chunkFillRequest,
  itemsFromFill,
  missingTables,
  scoreProposal,
  targetFieldKeys,
  verifyTablePlan,
} from '@mms/studio-model';
import { useEffect, useState } from 'react';
import { FileButton, Section } from '../components/common';
import { SuggestionsTable, type SuggestionFilter } from './SuggestionsTable';
import { useStudio } from '../context';
import {
  bridgeAvailable,
  previewFillFieldList,
  runFillFieldList,
  type BridgePreview,
} from '../lib/bridge';
import { readMappingSheetFile } from '../lib/files';
import { mappingSheetWorkbook, tablePlanWorkbook } from '../lib/sheets';
import { MIME, downloadFile } from '../lib/storage';
import { useOptionalWorkspace } from '../workspace';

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
  tableWrap: { overflowX: 'auto' },
  pre: {
    maxHeight: '260px',
    overflow: 'auto',
    fontSize: tokens.fontSizeBase200,
    backgroundColor: tokens.colorNeutralBackground3,
    padding: tokens.spacingVerticalS,
    borderRadius: tokens.borderRadiusMedium,
  },
});

type Busy = 'preview' | 'run' | undefined;

export function TablesStage() {
  const s = useStyles();
  const { state, send, setStage } = useStudio();
  const ws = useOptionalWorkspace();
  const target = state.project.targetDefinition;
  const plan = state.tablePlan;
  const [bridge, setBridge] = useState<boolean | undefined>();
  const [system, setSystem] = useState('SAP ECC 6.0');
  const [scope, setScope] = useState('');
  const [preview, setPreview] = useState<BridgePreview | undefined>();
  const [busy, setBusy] = useState<Busy>();
  const [message, setMessage] = useState<{ intent: 'error' | 'warning' | 'info'; text: string } | undefined>();
  const [filter, setFilter] = useState<SuggestionFilter>('all');

  useEffect(() => {
    let live = true;
    void bridgeAvailable().then((ok) => live && setBridge(ok));
    return () => {
      live = false;
    };
  }, []);

  const request = () =>
    buildFillRequest(state.project, {
      entity: state.project.businessEntity || state.project.name,
      system,
      scope,
    });
  const [progress, setProgress] = useState<string | undefined>();
  /** Rows Claude has not answered yet: a second press continues where it stopped. */
  const answered = new Set((state.proposal?.items ?? []).map((i) => `${i.sheet}.${i.field}`));
  const remaining = () => {
    const req = request();
    if (!req) return undefined;
    const rows = req.fieldList.filter((r) => !answered.has(`${r.sheet}.${r.field}`));
    return rows.length === 0 ? undefined : { ...req, fieldList: rows };
  };
  const left = remaining()?.fieldList.length ?? 0;

  const doPreview = async () => {
    const req = remaining() ?? request();
    if (!req) {
      setMessage({ intent: 'warning', text: 'There is no Field List to send. Fill in the Target step first.' });
      return;
    }
    setBusy('preview');
    setMessage(
      left === 0 && state.proposal
        ? { intent: 'info', text: 'All rows are already answered. This shows the first batch that would be sent if you ran again.' }
        : undefined,
    );
    try {
      const first = chunkFillRequest(req)[0]!;
      const p = await previewFillFieldList(first);
      if (p.ok) setPreview(p);
      else setMessage({ intent: 'error', text: p.error });
    } catch (e) {
      setMessage({ intent: 'error', text: (e as Error).message });
    } finally {
      setBusy(undefined);
    }
  };

  const doRun = async () => {
    const req = remaining();
    if (!req) return;
    setBusy('run');
    setMessage(undefined);
    setPreview(undefined);
    const chunks = chunkFillRequest(req);
    let done = 0;
    try {
      for (const chunk of chunks) {
        setProgress(`Claude is filling rows ${done + 1} to ${done + chunk.fieldList.length} of ${req.fieldList.length}`);
        const r = await runFillFieldList(chunk);
        if (r.status === 'refused') throw new Error(r.error);
        const read = itemsFromFill(r.output, chunk);
        if (!read.ok) throw new Error(`Claude's answer could not be used: ${read.error}`);
        // Merged into the current suggestions, so edits made while Claude works are never lost. Keep each chunk as
        // it arrives, so a failure later never loses what is done.
        send({
          type: 'proposalMerged',
          items: read.items,
          descriptions: read.tables.map((x): [string, string] => [x.table, x.description]),
        });
        done += chunk.fieldList.length;
        if (r.status === 'needs-review') {
          setMessage({ intent: 'warning', text: `Check rows ${done - chunk.fieldList.length + 1} to ${done}: ${r.issues.join(' ')}` });
        }
      }
      setMessage((m) => m ?? { intent: 'info', text: `Filled ${done} rows.` });
    } catch (e) {
      setMessage({
        intent: 'error',
        text: `${(e as Error).message} ${done > 0 ? `${done} rows are kept. ` : ''}Press the button again to continue with the rest.`,
      });
    } finally {
      setBusy(undefined);
      setProgress(undefined);
    }
  };

  const scored = state.proposal
    ? scoreProposal(state.project, state.proposal, { plan: state.tablePlan, dictionary: state.dictionary })
    : [];
  const downloadFilled = () => {
    const out = mappingSheetWorkbook(state.project, state.proposal, scored, state.tablePlan);
    if (out.ok) downloadFile('Source_Suggestions.xlsx', out.value.bytes, MIME['xlsx']!);
  };

  const locked = state.proposal?.finalizedAt !== undefined;
  const hasMapping = state.project.mappingDefinition.mappings.length > 0;

  /** An edited copy of the suggestions comes back here: only real differences change a row. */
  const onCorrections = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    if (locked || busy !== undefined) {
      setMessage({ intent: 'warning', text: locked ? 'The suggestions are finalized. Reopen them to upload corrections.' : 'Claude is working. Upload after it finishes.' });
      return;
    }
    // With a workspace the file is also kept in the object's suggestions folder, like sources and target.
    if (ws) {
      void ws.saveInput('suggestions', file).then((r) => {
        if (!r.ok) setMessage({ intent: 'warning', text: `"${file.name}" was not copied into the workspace folder: ${r.message}` });
      });
    }
    const at = new Date().toISOString();
    const r = await readMappingSheetFile(file, state.project, at);
    if (!r.ok) {
      setMessage({ intent: 'error', text: r.error });
      return;
    }
    const result = applyCorrections(state.proposal, r.proposal, targetFieldKeys(state.project));
    send({ type: 'suggestionsCorrected', uploaded: r.proposal });
    const skipped = [...r.warnings, ...result.ignored.map((k) => `${k}: not in the suggestions, ignored.`)];
    setMessage({
      intent: skipped.length > 0 ? 'warning' : 'info',
      text: `Read "${file.name}": ${result.changed} rows changed.${skipped.length > 0 ? ` ${skipped.join(' ')}` : ''}`,
    });
  };

  const reopen = () => {
    if (
      hasMapping &&
      !window.confirm('Mappings already exist. Changing the suggestions may change the tables you need. Reopen anyway?')
    )
      return;
    send({ type: 'suggestionsReopened' });
  };

  const downloadExcel = () => {
    if (!plan) return;
    const out = tablePlanWorkbook(plan, target?.name ?? state.project.name);
    if (out.ok) downloadFile('ECC_Extract_Table_List.xlsx', out.value.bytes, MIME['xlsx']!);
  };
  const downloadJson = () =>
    plan && downloadFile('ECC_Extract_Table_List.json', JSON.stringify(plan, null, 2), MIME['json']!);

  const loaded = state.project.sourceDefinitions.flatMap((d) => d.datasets.map((x) => x.name));
  const missing = plan ? missingTables(plan, loaded) : [];
  const checks = plan ? verifyTablePlan(plan, state.project, state.dictionary) : [];

  /** Why Ask Claude cannot be pressed right now, in words. */
  const askBlock =
    bridge !== true
      ? 'The Claude bridge is not running. Start it with npm run bridge.'
      : locked
        ? 'The suggestions are finalized. Reopen them to ask again.'
        : busy !== undefined
          ? 'Claude is working.'
          : state.proposal && left === 0
            ? 'Every row is already answered. Edited rows are never overwritten.'
            : !preview
              ? 'Press "Show what will be sent" first, so you see what Claude receives.'
              : undefined;

  return (
    <>
      <Section
        title="Source suggestions"
        hint="Claude proposes which source tables and fields your target needs, using only the target structure. It never sees your system or your data, so this is its independent opinion."
      >
        {!target ? (
          <MessageBar intent="warning" data-testid="tables-needs-target">
            <MessageBarBody>
              Load the target first. The suggestions start from the target structure.{' '}
              <Button appearance="transparent" onClick={() => setStage('target')}>
                Go to Target
              </Button>
            </MessageBarBody>
          </MessageBar>
        ) : (
          <div className={s.card}>
            <Text weight="semibold">1. Ask Claude</Text>
            <div className={s.row}>
              <Input
                aria-label="Source system"
                value={system}
                onChange={(_, d) => setSystem(d.value)}
                data-testid="tables-system"
              />
              <Text size={200} className={s.muted}>
                Source system and version
              </Text>
            </div>
            <Textarea
              aria-label="Scope"
              placeholder="Scope, for example: Nordics, company codes FI, SE, DK, classic FI-AA, full history"
              value={scope}
              onChange={(_, d) => setScope(d.value)}
              data-testid="tables-scope"
            />
            <div className={s.row}>
              <Button
                appearance="primary"
                disabled={askBlock !== undefined}
                onClick={() => void doRun()}
                data-testid="suggestions-ask"
              >
                {left > 0 && state.proposal ? `Continue (${left} rows left)` : 'Ask Claude'}
              </Button>
              <Button
                appearance="subtle"
                disabled={!bridge || busy !== undefined}
                onClick={() => void doPreview()}
                data-testid="tables-preview"
              >
                Show what will be sent
              </Button>
              {busy === 'run' && <Spinner size="tiny" label={progress ?? 'Claude is working, this can take a few minutes'} />}
            </div>
            {askBlock && (
              <Text size={200} className={s.muted} data-testid="suggestions-ask-reason">
                {askBlock}
              </Text>
            )}
            {bridge === false && <span data-testid="bridge-off" hidden />}
            {preview && (
              <pre className={s.pre} data-testid="tables-payload">
                {preview.payloadJson}
              </pre>
            )}

            <Text weight="semibold">2. Review and correct</Text>
            <Text size={200} className={s.muted}>
              Change any cell, add a source Claude missed, remove a wrong one. Your edits are marked "Edited by you" and
              Claude never overwrites them. For many changes, download the Excel, edit it and upload it back.
            </Text>
            <div className={s.row}>
              <Button onClick={downloadFilled} disabled={!state.proposal} data-testid="suggestions-download">
                Download suggestions (Excel)
              </Button>
              <FileButton
                label="Upload my corrections"
                accept=".xlsx,.csv,.json"
                onFiles={(f) => void onCorrections(f)}
                testId="suggestions-upload-input"
              />
            </div>
            {message && (
              <MessageBar intent={message.intent} data-testid="suggestions-message">
                <MessageBarBody>{message.text}</MessageBarBody>
              </MessageBar>
            )}
            {state.proposal && (
              <>
                <div className={s.row} role="group" aria-label="Filter suggestions">
                  {(['all', 'edited', 'unsure'] as const).map((f) => (
                    <Button
                      key={f}
                      size="small"
                      appearance={filter === f ? 'primary' : 'secondary'}
                      onClick={() => setFilter(f)}
                      data-testid={`suggestions-filter-${f}`}
                    >
                      {f === 'all' ? 'All' : f === 'edited' ? 'Edited' : 'Unsure'}
                    </Button>
                  ))}
                </div>
                <SuggestionsTable
                  proposal={state.proposal}
                  locked={locked || busy === 'run'}
                  filter={filter}
                  onEdit={(sheet, field, sources) =>
                    send({ type: 'suggestionEdited', sheet, field, sources })
                  }
                />
                <Text weight="semibold">3. Finalize</Text>
                <Text size={200} className={s.muted}>
                  Finalizing locks the suggestions and builds the list of tables you need structures for. You can reopen
                  it later.
                </Text>
                <div className={s.row}>
                  {locked ? (
                    <Button onClick={reopen} data-testid="suggestions-reopen">
                      Reopen suggestions
                    </Button>
                  ) : (
                    <Button
                      appearance="primary"
                      disabled={state.proposal.items.length === 0 || busy === 'run'}
                      onClick={() => send({ type: 'suggestionsFinalized' })}
                      data-testid="suggestions-finalize"
                    >
                      Finalize suggestions
                    </Button>
                  )}
                  {locked && (
                    <Button appearance="primary" onClick={() => setStage('structure')} data-testid="tables-next">
                      Next: source structure
                    </Button>
                  )}
                </div>
              </>
            )}
          </div>
        )}
      </Section>

      {plan && (
        <Section
          title={`Tables needed (${plan.tables.length})`}
          hint={locked ? 'From the finalized suggestions.' : 'Follows your suggestions while you edit them.'}
          actions={
            <div className={s.row}>
              <Button onClick={downloadExcel} data-testid="tables-download-xlsx">
                Download Excel
              </Button>
              <Button onClick={downloadJson} data-testid="tables-download-json">
                Download JSON
              </Button>
              {!state.proposal && plan.status === 'proposed' && (
                <Button appearance="primary" onClick={() => send({ type: 'tablePlanAccepted' })} data-testid="tables-accept">
                  Accept list
                </Button>
              )}
            </div>
          }
        >
          <div className={s.tableWrap}>
            <table data-testid="tables-list">
              <thead>
                <tr>
                  <th align="left">Table</th>
                  <th align="left">Description</th>
                  <th align="left">Key fields</th>
                  <th align="left">Fields</th>
                  <th align="left">Check</th>
                  <th align="left">Used by</th>
                  <th align="left">Source</th>
                </tr>
              </thead>
              <tbody>
                {plan.tables.map((t) => (
                  <tr key={t.table}>
                    <td>
                      <strong>{t.table}</strong>
                    </td>
                    <td>{t.description}</td>
                    <td>{t.keyFields.join(', ')}</td>
                    <td>{t.fieldsToExtract.length}</td>
                    <td data-testid={`check-${t.table}`}>
                      {(() => {
                        const c = checks.find((x) => x.table === t.table);
                        if (!c || c.structure === 'none') return 'Check in SE11';
                        return c.missing.length > 0
                          ? `${c.verified.length} verified, not in table: ${c.missing.join(', ')}`
                          : `Verified (${c.verified.length})`;
                      })()}
                    </td>
                    <td>{t.usedBy.join(', ')}</td>
                    <td>
                      {t.sources.length === 0
                        ? '-'
                        : t.sources.map((x) => (
                            <a key={x.url} href={x.url} target="_blank" rel="noreferrer">
                              {x.title}
                            </a>
                          ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {locked && missing.length > 0 && (
            <Text size={200} className={s.muted} data-testid="tables-missing">
              Still to load in Sources: {missing.join(', ')}
            </Text>
          )}
        </Section>
      )}
    </>
  );
}
