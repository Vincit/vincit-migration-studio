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
  buildFillRequest,
  chunkFillRequest,
  itemsFromFill,
  mergeProposal,
  missingTables,
  scoreProposal,
  tablePlanFromProposal,
  verifyTablePlan,
} from '@mms/studio-model';
import { useEffect, useState } from 'react';
import { Section } from '../components/common';
import { UploadZone } from '../components/UploadZone';
import { useStudio } from '../context';
import {
  bridgeAvailable,
  previewFillFieldList,
  runFillFieldList,
  type BridgePreview,
} from '../lib/bridge';
import { readTablePlanFile } from '../lib/files';
import { mappingSheetWorkbook, tablePlanWorkbook } from '../lib/sheets';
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
  const target = state.project.targetDefinition;
  const plan = state.tablePlan;
  const [bridge, setBridge] = useState<boolean | undefined>();
  const [system, setSystem] = useState('SAP ECC 6.0');
  const [scope, setScope] = useState('');
  const [preview, setPreview] = useState<BridgePreview | undefined>();
  const [busy, setBusy] = useState<Busy>();
  const [message, setMessage] = useState<{ intent: 'error' | 'warning' | 'info'; text: string } | undefined>();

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
    const req = remaining();
    if (!req) return;
    setBusy('preview');
    setMessage(undefined);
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
    let proposal = state.proposal;
    const descriptions = new Map<string, string>();
    for (const t of state.tablePlan?.tables ?? []) descriptions.set(t.table.toUpperCase(), t.description);
    let done = 0;
    try {
      for (const chunk of chunks) {
        setProgress(`Claude is filling rows ${done + 1} to ${done + chunk.fieldList.length} of ${req.fieldList.length}`);
        const r = await runFillFieldList(chunk);
        if (r.status === 'refused') throw new Error(r.error);
        const read = itemsFromFill(r.output, chunk);
        if (!read.ok) throw new Error(`Claude's answer could not be used: ${read.error}`);
        proposal = mergeProposal(proposal, read.items, new Date().toISOString());
        for (const t of read.tables) descriptions.set(t.table.toUpperCase(), t.description);
        // Keep each chunk as it arrives, so a failure later never loses what is done.
        send({ type: 'proposalSet', proposal });
        send({ type: 'tablePlanSet', plan: tablePlanFromProposal(proposal, descriptions, new Date().toISOString()) });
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
    if (out.ok) downloadFile('Field_List_Mapping.xlsx', out.value.bytes, MIME['xlsx']!);
  };

  const onUpload = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    const r = await readTablePlanFile(file, new Date().toISOString());
    if (r.ok) {
      send({ type: 'tablePlanSet', plan: r.plan });
      setMessage({ intent: 'info', text: `Read ${r.plan.tables.length} tables from "${file.name}".` });
    } else {
      setMessage({ intent: 'error', text: r.error });
    }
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

  return (
    <>
      <Section
        title="Source tables"
        hint="Find out which source tables the target needs. Claude proposes them from the target structure, or you upload a list you already have."
      >
        {!target ? (
          <MessageBar intent="warning" data-testid="tables-needs-target">
            <MessageBarBody>
              Load the target first. The table search starts from the target structure.{' '}
              <Button appearance="transparent" onClick={() => setStage('target')}>
                Go to Target
              </Button>
            </MessageBarBody>
          </MessageBar>
        ) : (
          <div className={s.card}>
            <Text weight="semibold">Fill the Field List with Claude</Text>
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
            {bridge === false && (
              <MessageBar intent="info" data-testid="bridge-off">
                <MessageBarBody>
                  The Claude bridge is not running. Start it with <code>npm run bridge</code>, or upload a
                  table list below.
                </MessageBarBody>
              </MessageBar>
            )}
            <div className={s.row}>
              <Button
                disabled={!bridge || busy !== undefined}
                onClick={() => void doPreview()}
                data-testid="tables-preview"
              >
                Show what will be sent
              </Button>
              <Button
                appearance="primary"
                disabled={!bridge || busy !== undefined || !preview}
                onClick={() => void doRun()}
                data-testid="tables-run"
              >
                {left > 0 && state.proposal ? `Continue (${left} rows left)` : 'Fill the Field List with Claude'}
              </Button>
              {busy === 'run' && <Spinner size="tiny" label={progress ?? 'Claude is working, this can take a few minutes'} />}
            </div>
            <Text size={200} className={s.muted}>
              Claude gets the Field List only: descriptions, types and lengths, never data. It answers every row with the most likely source table and field, then the table list below is built from the answers.
            </Text>
            {state.proposal && (
              <div className={s.row}>
                <Button onClick={downloadFilled} data-testid="fill-download">
                  Download the filled Field List (Excel)
                </Button>
                <Text size={200} className={s.muted}>
                  {state.proposal.items.length} rows answered. Edit in Excel and upload it back in Map.
                </Text>
              </div>
            )}
            {preview && (
              <pre className={s.pre} data-testid="tables-payload">
                {preview.payloadJson}
              </pre>
            )}
          </div>
        )}
        <UploadZone
          label="Upload table list"
          expects="Excel (.xlsx), .csv or the .json download. Columns: Table (or ECC Table), Description, Key Fields, Fields to Extract, Suggested Selection, Join To, Used By."
          accept=".xlsx,.csv,.json"
          onFiles={(f) => void onUpload(f)}
          testId="tables-file-input"
        />
        {message && (
          <MessageBar intent={message.intent} data-testid="tables-message">
            <MessageBarBody>{message.text}</MessageBarBody>
          </MessageBar>
        )}
      </Section>

      {plan && (
        <Section
          title={`Proposed tables (${plan.tables.length})`}
          hint={
            plan.origin === 'claude'
              ? 'Found by Claude from public SAP information. Field lists are not verified against your system; the next step checks them against the real table structures.'
              : 'Read from your file.'
          }
          actions={
            <div className={s.row}>
              <Button onClick={downloadExcel} data-testid="tables-download-xlsx">
                Download Excel
              </Button>
              <Button onClick={downloadJson} data-testid="tables-download-json">
                Download JSON
              </Button>
              {plan.status === 'proposed' ? (
                <Button
                  appearance="primary"
                  onClick={() => send({ type: 'tablePlanAccepted' })}
                  data-testid="tables-accept"
                >
                  Accept list
                </Button>
              ) : (
                <Button appearance="primary" onClick={() => setStage('sources')} data-testid="tables-next">
                  Next: load the tables
                </Button>
              )}
              <Button onClick={() => send({ type: 'tablePlanCleared' })}>Clear</Button>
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
          {plan.status === 'accepted' && missing.length > 0 && (
            <Text size={200} className={s.muted} data-testid="tables-missing">
              Still to load in Sources: {missing.join(', ')}
            </Text>
          )}
        </Section>
      )}
    </>
  );
}
