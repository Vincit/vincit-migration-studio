import {
  importCsv,
  importFieldDictionary,
  importTextDictionary,
  type TextDictionary,
  importXlsx,
  type FieldDictionary,
  type ImportedSource,
} from '@mms/file-import';
import type { Diagnostic } from '@mms/mapping-core';
import { parseTablePlanJson, tablePlanFromRows, type TablePlanReadResult } from '@mms/studio-model';

export interface Notice {
  id: string;
  severity: 'error' | 'warning' | 'info';
  text: string;
}

let counter = 0;
const notice = (severity: Notice['severity'], text: string): Notice => ({
  id: `n${counter++}`,
  severity,
  text,
});

const extension = (name: string): string => name.toLowerCase().replace(/^.*\./, '');

/** Reads CSV and Excel files into canonical sources. Files that cannot be read become notices. */
export async function readSourceFiles(
  files: readonly File[],
): Promise<{ imported: ImportedSource[]; notices: Notice[] }> {
  const imported: ImportedSource[] = [];
  const notices: Notice[] = [];
  for (const file of files) {
    const ext = extension(file.name);
    if (ext !== 'csv' && ext !== 'xlsx') {
      notices.push(
        notice(
          'error',
          `"${file.name}" was not loaded: only .csv and .xlsx files can be used as sources.`,
        ),
      );
      continue;
    }
    const result =
      ext === 'csv'
        ? importCsv(await file.text(), { fileName: file.name })
        : importXlsx(new Uint8Array(await file.arrayBuffer()), { fileName: file.name });
    if (result.ok) imported.push(result.value);
    else
      notices.push(
        notice(
          'error',
          `"${file.name}" was not loaded: ${result.issues.map((i) => i.message).join(' ')}`,
        ),
      );
  }
  return { imported, notices };
}

export async function readDictionaryFile(
  file: File,
): Promise<{ dictionary: FieldDictionary; diagnostics: Diagnostic[] } | { error: string }> {
  const r = importFieldDictionary(await file.text());
  return r.ok
    ? r.value.dictionary.entries.length === 0
      ? { error: `"${file.name}" has no usable field entries.` }
      : { dictionary: r.value.dictionary, diagnostics: r.value.diagnostics }
    : { error: r.issues.map((i) => i.message).join(' ') };
}

export const stripExtension = (name: string): string => name.replace(/\.[^.]+$/, '');
export { notice };

/** Reads an uploaded table list: the JSON download, or an Excel / CSV sheet with a Table column. */
export async function readTablePlanFile(
  file: File,
  at: string,
): Promise<TablePlanReadResult> {
  const ext = extension(file.name);
  if (ext === 'json') return parseTablePlanJson(await file.text());
  if (ext !== 'csv' && ext !== 'xlsx') {
    return { ok: false, error: `"${file.name}": use .xlsx, .csv or .json.` };
  }
  const result =
    ext === 'csv'
      ? importCsv(await file.text(), { fileName: file.name })
      : importXlsx(new Uint8Array(await file.arrayBuffer()), { fileName: file.name });
  if (!result.ok) return { ok: false, error: result.issues.map((i) => i.message).join(' ') };
  // The first sheet that has a table column wins (the sample workbook has the list on its first sheet).
  for (const ds of result.value.source.datasets) {
    const data = result.value.rows.find((r) => r.datasetId === ds.id);
    if (!data) continue;
    const names = ds.fields.map((f) => f.displayName);
    const rows = data.rows.map((r) => Object.fromEntries(names.map((n, i) => [n, r[i] ?? ''])));
    const plan = tablePlanFromRows(rows, at);
    if (plan.ok) return plan;
  }
  return { ok: false, error: `"${file.name}" has no sheet with a Table column.` };
}

/** Reads a DD02T / DD03T description export. */
export async function readTextDictionaryFile(
  file: File,
): Promise<{ texts: TextDictionary } | { error: string }> {
  const r = importTextDictionary(await file.text());
  return r.ok ? { texts: r.value } : { error: `"${file.name}": ${r.message}` };
}
