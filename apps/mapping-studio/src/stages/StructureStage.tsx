import { Button, Input, MessageBar, MessageBarBody, Select, Spinner, Text, makeStyles, tokens } from '@fluentui/react-components';
import {
  detectDictionaryColumns,
  dictionaryGridFromBytes,
  importFieldDictionaryRows,
  mergeDictionary,
  type DictionaryColumns,
  type FieldDictionary,
} from '@mms/file-import';
import {
  applyTemplate,
  applyGapAnswers,
  buildGapRequest,
  generationRemovals,
  generationSummary,
  matchTemplate,
  proposalFromClaude,
  scoreProposal,
  structureStatus,
  suggestionGaps,
} from '@mms/studio-model';
import { useEffect, useMemo, useState } from 'react';
import { useOptionalWorkspace } from '../workspace';
import { FileButton, Section } from '../components/common';
import { useStudio } from '../context';
import { bridgeAvailable, previewProposeMapping, runProposeMapping, type BridgePreview } from '../lib/bridge';
import { loadTemplates, saveTemplate } from '../lib/column-templates';
import { mappingSheetWorkbook, tablePlanWorkbook } from '../lib/sheets';
import { MIME, downloadFile } from '../lib/storage';
import { UndoBar } from './UndoBar';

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
  grid: { display: 'grid', gridTemplateColumns: 'max-content 1fr', gap: tokens.spacingVerticalXS, alignItems: 'center' },
});

type Role = keyof DictionaryColumns;
/** The columns the user may check, with what each one is for. Table and Field are required. */
const ROLES: { role: Role; label: string; required?: boolean }[] = [
  { role: 'table', label: 'Table', required: true },
  { role: 'field', label: 'Field', required: true },
  { role: 'description', label: 'Description' },
  { role: 'typeName', label: 'Type' },
  { role: 'userLength', label: 'Length' },
  { role: 'decimals', label: 'Decimals' },
  { role: 'key', label: 'Key' },
  { role: 'checkTable', label: 'Check table' },
];
const NONE = '(none)';

/** Source structure: the structures of the tables the finalized suggestions need. */
export function StructureStage() {
  const s = useStyles();
  const { state, send, setStage, sendWithUndo } = useStudio();
  const ws = useOptionalWorkspace();
  const plan = state.tablePlan;
  const finalized = state.proposal?.finalizedAt !== undefined;
  const status = structureStatus(plan, state.dictionary);
  const [grid, setGrid] = useState<{ rows: string[][]; fileName: string } | undefined>();
  const [chosen, setChosen] = useState<Partial<DictionaryColumns>>({});
  /** What was loaded before this file, so correcting a column never leaves tables from a wrong reading behind. */
  const [base, setBase] = useState<FieldDictionary | undefined>();
  const [generated, setGenerated] = useState(false);
  const [bridge, setBridge] = useState<boolean | undefined>();
  const [shown, setShown] = useState<{ preview: BridgePreview; key: string } | undefined>();
  const [gapBusy, setGapBusy] = useState(false);
  const [templateName, setTemplateName] = useState('');
  useEffect(() => {
    let live = true;
    void bridgeAvailable().then((ok) => live && setBridge(ok));
    return () => {
      live = false;
    };
  }, []);
  const [message, setMessage] = useState<{ intent: 'error' | 'warning' | 'info'; text: string } | undefined>();

  const load = (rows: string[][], fileName: string, columns: Partial<DictionaryColumns>, before = base): boolean => {
    const r = importFieldDictionaryRows(rows, { columns });
    if (!r.ok) {
      setMessage({ intent: 'error', text: r.issues.map((i) => i.message).join(' ') });
      return false;
    }
    if (r.value.dictionary.entries.length === 0) {
      setMessage({ intent: 'error', text: `"${fileName}" has no usable field entries.` });
      return false;
    }
    send({
      type: 'dictionaryLoaded',
      dictionary: mergeDictionary(before, r.value.dictionary),
      diagnostics: r.value.diagnostics,
    });
    // The source tables follow the structure at once, so Map can start; if that would drop a mapping, the screen asks.
    send({ type: 'structureApplied' });
    setMessage(undefined);
    return true;
  };

  const onUpload = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    // With a workspace the file is also kept in the object's dictionary folder, like sources and target.
    if (ws) {
      void ws.saveInput('dictionary', file).then((r) => {
        if (!r.ok) setMessage({ intent: 'warning', text: `"${file.name}" was not copied into the workspace folder: ${r.message}` });
      });
    }
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const strict = dictionaryGridFromBytes(file.name, bytes);
      // A file nobody recognises still reaches the column check, so the user can say which column is which.
      const read = strict.ok ? strict : dictionaryGridFromBytes(file.name, bytes, { lenient: true });
      if (!read.ok) {
        setGrid(undefined);
        setMessage({ intent: 'error', text: read.issues.map((i) => i.message).join(' ') });
        return;
      }
      const headers = read.value.rows[0] ?? [];
      const template = matchTemplate(headers, loadTemplates());
      // A template only supplies the roles whose header is in this file; detection fills the rest.
      const columns = template ? { ...detectColumns(headers), ...applyTemplate(headers, template) } : detectColumns(headers);
      const before = state.dictionary;
      setBase(before);
      setGrid({ rows: read.value.rows, fileName: file.name });
      setChosen(columns);
      if (template || strict.ok) {
        const ok = load(read.value.rows, file.name, columns, before);
        if (ok && template) setMessage({ intent: 'info', text: `Template applied: ${template.name}` });
      } else {
        setMessage({
          intent: 'warning',
          text: `${strict.issues.map((i) => i.message).join(' ')} Pick the Table and Field columns below.`,
        });
      }
    } catch (e) {
      setMessage({ intent: 'error', text: `"${file.name}" could not be read: ${(e as Error).message}` });
    }
  };

  const saveAsTemplate = () => {
    const name = templateName.trim();
    if (name === '') return;
    const ok = saveTemplate({ name, columns: chosen });
    setTemplateName('');
    setMessage(
      ok
        ? { intent: 'info', text: `Saved column template "${name}". The next file with these headers needs no checking.` }
        : { intent: 'warning', text: 'The template could not be saved in this browser.' },
    );
  };

  const change = (role: Role, value: string) => {
    if (!grid) return;
    const next = { ...chosen, [role]: value };
    setChosen(next);
    if (next.table === undefined || next.table === '' || next.field === undefined || next.field === '') {
      setMessage({ intent: 'warning', text: 'Pick the Table and Field columns.' });
      return;
    }
    load(grid.rows, grid.fileName, next);
  };

  const summary = generationSummary(state);
  const gaps = suggestionGaps(state);
  // These simulate a rebuild or build a request: not on every keystroke elsewhere on the screen.
  const removals = useMemo(
    () => generationRemovals(state),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state.project, state.dictionary, state.tablePlan, state.proposal],
  );
  const hasStructureSource = state.project.sourceDefinitions.some((x) => x.id === 'src-source-structure');
  const gapRequest = () =>
    buildGapRequest(state, { entity: state.project.businessEntity || state.project.name, system: 'the source system' });
  const gapKey = useMemo(
    () => JSON.stringify(gapRequest() ?? null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state.project, state.dictionary, state.tablePlan, state.proposal],
  );
  // A preview counts only while the request it showed is still the request that would be sent.
  const gapPreview = shown && shown.key === gapKey ? shown.preview : undefined;
  const gapBlock =
    bridge !== true
      ? 'The Claude bridge is not running. Start it with npm run bridge.'
      : gapBusy
        ? 'Claude is working.'
        : !gapPreview
          ? 'Press "Show what will be sent" first, so you see what Claude receives.'
          : undefined;

  const showGapPreview = async () => {
    const req = gapRequest();
    if (!req) {
      setMessage({ intent: 'warning', text: 'Nothing to send yet: the source tables for these suggestions are not built. Check the warning above about what a rebuild would remove.' });
      return;
    }
    setGapBusy(true);
    try {
      const p = await previewProposeMapping(req);
      if (p.ok) setShown({ preview: p, key: JSON.stringify(req) });
      else setMessage({ intent: 'error', text: p.error });
    } catch (e) {
      setMessage({ intent: 'error', text: (e as Error).message });
    } finally {
      setGapBusy(false);
    }
  };

  const runGaps = async () => {
    const req = gapRequest();
    if (!req) return;
    setGapBusy(true);
    setShown(undefined);
    try {
      const r = await runProposeMapping(req);
      if (r.status === 'refused') throw new Error(r.error);
      const at = new Date().toISOString();
      const read = proposalFromClaude(r.output, at);
      if (!read.ok) throw new Error(`Claude's answer could not be used: ${read.error}`);
      const usable = applyGapAnswers(state, read.proposal.items);
      send({ type: 'gapsAnswered', items: read.proposal.items });
      setMessage(
        usable
          ? { intent: 'info', text: 'Claude looked at the near-misses. Answers that name a real field were applied for review.' }
          : { intent: 'warning', text: 'Claude gave no answer that names a field in the structure, so nothing was changed. You can try again or map these in Map.' },
      );
    } catch (e) {
      setMessage({ intent: 'error', text: (e as Error).message });
    } finally {
      setGapBusy(false);
    }
  };

  const downloadMapping = () => {
    if (!state.proposal) return;
    const scored = scoreProposal(state.project, state.proposal, {
      plan: state.tablePlan,
      dictionary: state.dictionary,
      waitingForStructure: true,
    });
    const out = mappingSheetWorkbook(state.project, state.proposal, scored, state.tablePlan);
    if (out.ok) downloadFile('Mapping_Sheet.xlsx', out.value.bytes, MIME['xlsx']!);
  };

  const downloadList = () => {
    if (!plan) return;
    const out = tablePlanWorkbook(plan, state.project.targetDefinition?.name ?? state.project.name);
    if (out.ok) downloadFile('Needed_Tables.xlsx', out.value.bytes, MIME['xlsx']!);
  };

  const entries = state.dictionary?.entries ?? [];
  const tables = new Set(entries.map((e) => e.table.toUpperCase())).size;
  const described = entries.filter((e) => e.description !== undefined).length;

  if (!finalized || !plan) {
    return (
      <Section title="Source structure" hint="The structure of the tables the suggestions need.">
        <MessageBar intent="warning" data-testid="structure-needs-suggestions">
          <MessageBarBody>
            Finalize the source suggestions first. They say which tables you need structures for.{' '}
            <Button appearance="transparent" onClick={() => setStage('tables')}>
              Go to Source suggestions
            </Button>
          </MessageBarBody>
        </MessageBar>
      </Section>
    );
  }

  return (
    <Section
      title="Source structure"
      hint="Provide the structure (table, field, and if you have it description, type, length) of the tables below. Mapping works from structure alone, so no data is needed yet."
    >
      <div className={s.card}>
        <Text weight="semibold">{plan.tables.length} tables needed</Text>
        <Text size={200} className={s.muted}>
          {status.needed.join(', ')}
        </Text>
        <div className={s.row}>
          <Button onClick={downloadList} data-testid="structure-download-list">
            Download list of needed tables (Excel)
          </Button>
          <FileButton
            label="Upload source structure"
            accept=".xlsx,.csv"
            onFiles={(f) => void onUpload(f)}
            testId="structure-upload-input"
          />
        </div>
        {message && (
          <MessageBar intent={message.intent} data-testid="structure-message">
            <MessageBarBody>{message.text}</MessageBarBody>
          </MessageBar>
        )}
        <Text weight="semibold" data-testid="structure-status">
          Received {status.received.length} of {status.needed.length} tables
        </Text>
        {status.missing.length > 0 && (
          <Text size={200} className={s.muted} data-testid="structure-missing">
            Missing: {status.missing.join(', ')}
          </Text>
        )}
        {entries.length > 0 && (
          <Text size={200} data-testid="structure-fields-summary">
            {entries.length} fields in {tables} tables, {described} with a description
          </Text>
        )}
        <Text weight="semibold">Map</Text>
        <Text size={200} className={s.muted}>
          The source tables are built from the structure as soon as you upload it, so you can map in Map without any
          data. Optionally pre-fill the mapping from your suggestions: confident ones become mappings for review,
          your edited rows and existing mappings are kept, and nothing is approved.
        </Text>
        <div className={s.row}>
          <Button
            appearance="primary"
            disabled={!summary.ready || removals.length > 0}
            onClick={() => {
              send({ type: 'mappingGenerated' });
              setGenerated(true);
            }}
            data-testid="generate-mapping"
          >
            Pre-fill from suggestions
          </Button>
          {(generated || hasStructureSource) && (
            <>
              <Button onClick={() => setStage('map')} data-testid="generate-open-map">
                Open Map
              </Button>
              <Button onClick={downloadMapping} data-testid="generate-download">
                Download mapping (Excel)
              </Button>
            </>
          )}
        </div>
        <UndoBar />
        {removals.length > 0 && (
          <MessageBar intent="warning" data-testid="generate-removals">
            <MessageBarBody>
              Some structure changed in a way that would remove {removals.length} things that depend on it (a field or
              table that is no longer in the structure or the suggestions). Nothing was removed; the tables that lose
              nothing were updated. Would be removed: {removals.join('; ')}.{' '}
              <Button
                size="small"
                onClick={() => {
                  sendWithUndo({ type: 'structureApplied', force: true }, `Rebuilt the source tables and removed: ${removals.join('; ')}.`);
                }}
                data-testid="generate-confirm"
              >
                Remove them and rebuild
              </Button>
            </MessageBarBody>
          </MessageBar>
        )}
        {!summary.ready && summary.reason && (
          <Text size={200} className={s.muted} data-testid="generate-reason">
            {summary.reason}
          </Text>
        )}
        {(generated || hasStructureSource) && (
          <Text data-testid="generate-summary">
            {summary.mapped} mapped for review, {summary.counts.red} suggestions need attention
            {summary.missingTables.length > 0 ? `, no structure yet for: ${summary.missingTables.join(', ')}` : ''}.
          </Text>
        )}
        {(generated || hasStructureSource) && gaps.length > 0 && (
          <div className={s.card}>
            <Text data-testid="gaps-count">
              {gaps.length} suggestions name a field the structure does not have.
            </Text>
            <Text size={200} className={s.muted}>
              Claude can look for the closest real field. It sees structure only, never data. Its answers count only
              when they name a field that exists, and your edited rows are never changed.
            </Text>
            <div className={s.row}>
              <Button disabled={bridge !== true || gapBusy} onClick={() => void showGapPreview()} data-testid="gaps-preview">
                Show what will be sent
              </Button>
              <Button
                appearance="primary"
                disabled={gapBlock !== undefined}
                onClick={() => void runGaps()}
                data-testid="gaps-run"
              >
                Fix {gaps.length} with Claude
              </Button>
              {gapBusy && <Spinner size="tiny" label="Claude is working" />}
            </div>
            {gapBlock && (
              <Text size={200} className={s.muted} data-testid="gaps-reason">
                {gapBlock}
              </Text>
            )}
            {gapPreview && <pre style={{ maxHeight: 200, overflow: 'auto', fontSize: 12 }}>{gapPreview.payloadJson}</pre>}
          </div>
        )}
        {grid && (
          <div data-testid="structure-columns">
            <Text weight="semibold">Columns in "{grid.fileName}"</Text>
            <div className={s.grid}>
              {ROLES.map(({ role, label, required }) => (
                <label key={role} style={{ display: 'contents' }}>
                  <Text>{label}</Text>
                  <Select
                    aria-label={label}
                    value={chosen[role] ?? (required ? '' : NONE)}
                    onChange={(_, d) => change(role, d.value)}
                    data-testid={`structure-column-${role}`}
                  >
                    {required ? <option value="">(choose)</option> : <option value={NONE}>{NONE}</option>}
                    {(grid.rows[0] ?? []).map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </Select>
                </label>
              ))}
            </div>
          </div>
        )}
        {grid && (
          <div className={s.row}>
            <Input
              aria-label="Template name"
              placeholder="Name for this column choice"
              value={templateName}
              onChange={(_, d) => setTemplateName(d.value)}
              data-testid="structure-template-name"
            />
            <Button onClick={saveAsTemplate} disabled={templateName.trim() === ''} data-testid="structure-template-save">
              Save column template
            </Button>
          </div>
        )}
        <div className={s.row}>
          <Button appearance="primary" onClick={() => setStage('map')} data-testid="structure-next">
            Next: map
          </Button>
        </div>
      </div>
    </Section>
  );
}

/** The columns found by alias, limited to the roles shown. */
function detectColumns(headers: readonly string[]): Partial<DictionaryColumns> {
  const found = detectDictionaryColumns(headers).columns;
  const out: Partial<DictionaryColumns> = {};
  for (const { role } of ROLES) if (found[role] !== undefined) out[role] = found[role];
  return out;
}
