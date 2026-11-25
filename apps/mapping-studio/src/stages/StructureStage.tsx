import { Button, Input, MessageBar, MessageBarBody, Select, Text, makeStyles, tokens } from '@fluentui/react-components';
import {
  detectDictionaryColumns,
  dictionaryGridFromBytes,
  importFieldDictionaryRows,
  mergeDictionary,
  type DictionaryColumns,
  type FieldDictionary,
} from '@mms/file-import';
import { applyTemplate, matchTemplate, structureStatus } from '@mms/studio-model';
import { useState } from 'react';
import { FileButton, Section } from '../components/common';
import { useStudio } from '../context';
import { loadTemplates, saveTemplate } from '../lib/column-templates';
import { tablePlanWorkbook } from '../lib/sheets';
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
  const { state, send, setStage } = useStudio();
  const plan = state.tablePlan;
  const finalized = state.proposal?.finalizedAt !== undefined;
  const status = structureStatus(plan, state.dictionary);
  const [grid, setGrid] = useState<{ rows: string[][]; fileName: string } | undefined>();
  const [chosen, setChosen] = useState<Partial<DictionaryColumns>>({});
  /** What was loaded before this file, so correcting a column never leaves tables from a wrong reading behind. */
  const [base, setBase] = useState<FieldDictionary | undefined>();
  const [templateName, setTemplateName] = useState('');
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
    setMessage(undefined);
    return true;
  };

  const onUpload = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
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
          <Button appearance="primary" onClick={() => setStage('sources')} data-testid="structure-next">
            Next: sources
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
