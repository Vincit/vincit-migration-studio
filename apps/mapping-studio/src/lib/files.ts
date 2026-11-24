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
import {
  parseProposalJson,
  parseTablePlanJson,
  proposalFromSheetRows,
  tablePlanFromRows,
  type TablePlanReadResult,
} from '@mms/studio-model';
import type { Project } from '@mms/mapping-core';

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
  const bytes = ext === 'xlsx' ? new Uint8Array(await file.arrayBuffer()) : undefined;
  const csvText = ext === 'csv' ? await file.text() : undefined;
  let lastError = `"${file.name}" has no sheet with a Table column.`;
  // The styled list has a title band above the header, so try the header on rows 1 to 4.
  for (const headerRow of ext === 'xlsx' ? [3, 1, 2, 4] : [undefined]) {
    const result =
      csvText !== undefined
        ? importCsv(csvText, { fileName: file.name })
        : importXlsx(bytes!, { fileName: file.name, ...(headerRow ? { headerRow } : {}) });
    if (!result.ok) {
      lastError = result.issues.map((i) => i.message).join(' ');
      continue;
    }
    // The first sheet that has a table column wins (the sample workbook has the list on its first sheet).
    for (const ds of result.value.source.datasets) {
      const data = result.value.rows.find((r) => r.datasetId === ds.id);
      if (!data) continue;
      const names = ds.fields.map((f) => f.displayName);
      const rows = data.rows.map((r) => Object.fromEntries(names.map((n, i) => [n, r[i] ?? ''])));
      const plan = tablePlanFromRows(rows, at);
      if (plan.ok) return plan;
    }
  }
  return { ok: false, error: lastError };
}

/** Reads a DD02T / DD03T description export. */
export async function readTextDictionaryFile(
  file: File,
): Promise<{ texts: TextDictionary } | { error: string }> {
  const r = importTextDictionary(await file.text());
  return r.ok ? { texts: r.value } : { error: `"${file.name}": ${r.message}` };
}

export type MappingSheetFileResult =
  | { ok: true; proposal: import('@mms/studio-model').Proposal; filled: number; warnings: string[] }
  | { ok: false; error: string };

/** Reads an edited mapping sheet (.xlsx or .csv), or a proposal .json, into a proposal. */
export async function readMappingSheetFile(
  file: File,
  project: Project,
  at: string,
): Promise<MappingSheetFileResult> {
  const ext = extension(file.name);
  if (ext === 'json') {
    const r = parseProposalJson(await file.text());
    return r.ok ? { ok: true, proposal: r.proposal, filled: r.proposal.items.length, warnings: [] } : r;
  }
  if (ext !== 'csv' && ext !== 'xlsx') return { ok: false, error: `"${file.name}": use .xlsx, .csv or .json.` };
  const bytes = ext === 'xlsx' ? new Uint8Array(await file.arrayBuffer()) : undefined;
  const csvText = ext === 'csv' ? await file.text() : undefined;
  let lastError = `"${file.name}" has no sheet with the columns Sheet Name and Target Field.`;
  // The styled sheet has a title band above the header, so try the header on rows 1 to 4.
  for (const headerRow of ext === 'xlsx' ? [3, 1, 2, 4] : [undefined]) {
    const result =
      csvText !== undefined
        ? importCsv(csvText, { fileName: file.name })
        : importXlsx(bytes!, { fileName: file.name, ...(headerRow ? { headerRow } : {}) });
    if (!result.ok) {
      lastError = result.issues.map((i) => i.message).join(' ');
      continue;
    }
    for (const ds of result.value.source.datasets) {
      const data = result.value.rows.find((r) => r.datasetId === ds.id);
      if (!data) continue;
      const names = ds.fields.map((f) => f.displayName);
      const rows = data.rows.map((r) => Object.fromEntries(names.map((n, i) => [n, r[i] ?? ''])));
      const read = proposalFromSheetRows(rows, project, at);
      if (read.ok) return { ok: true, proposal: read.proposal, filled: read.filled, warnings: read.warnings };
      lastError = read.error;
    }
  }
  return { ok: false, error: lastError };
}
