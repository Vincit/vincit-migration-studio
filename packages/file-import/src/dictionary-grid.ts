import type { Result } from '@mms/mapping-core';
import { strFromU8 } from 'fflate';
import { diag } from './common.js';
import { detectDictionaryColumns } from './dictionary.js';
import { detectDelimiter, parseCsvText } from './csv.js';
import { importXlsx, listXlsxSheets } from './xlsx.js';

export interface DictionaryGrid {
  /** The header row first, then the data rows. */
  rows: string[][];
  /** The sheet the structure was found on (xlsx only). */
  sheet?: string;
}

const extensionOf = (name: string): string => name.slice(name.lastIndexOf('.') + 1).toLowerCase();
const hasTableAndField = (headers: readonly string[]): boolean => detectDictionaryColumns(headers).missing.length === 0;

const notFound = (fileName: string, seen: readonly string[]): Result<DictionaryGrid> => ({
  ok: false,
  issues: [
    diag(
      'error',
      'DICT_COLUMN_MISSING',
      `"${fileName}" has no Table and Field columns. Columns found: ${seen.length > 0 ? seen.join(', ') : 'none'}.`,
    ),
  ],
});

/**
 * Reads a structure file (csv or xlsx) into rows with the header first. For xlsx the first visible sheet that has
 * a Table and a Field header (on one of its first five rows) is used, so a title row above the header is fine.
 */
export function dictionaryGridFromBytes(
  fileName: string,
  bytes: Uint8Array,
  options: { lenient?: boolean } = {},
): Result<DictionaryGrid> {
  const ext = extensionOf(fileName);
  if (ext === 'csv') {
    const body = strFromU8(bytes);
    const parsed = parseCsvText(body, detectDelimiter(body));
    if (!parsed.ok) return { ok: false, issues: [diag('error', parsed.code, parsed.message)] };
    const rows = parsed.rows.map((r) => r.cells.map((c) => c ?? ''));
    if (rows[0] && (hasTableAndField(rows[0]) || options.lenient)) return { ok: true, value: { rows } };
    return notFound(fileName, rows[0] ?? []);
  }
  if (ext !== 'xlsx') {
    return {
      ok: false,
      issues: [diag('error', 'DICT_FILE_TYPE', `"${fileName}": use a .xlsx or .csv file.`)],
    };
  }
  const sheets = listXlsxSheets(bytes);
  if (!sheets.ok) return sheets;
  let firstSeen: string[] = [];
  let firstGrid: DictionaryGrid | undefined;
  for (const sheet of sheets.value.filter((s) => !s.hidden)) {
    for (const headerRow of [1, 2, 3, 4, 5]) {
      const r = importXlsx(bytes, { fileName, sheets: [sheet.name], headerRow });
      if (!r.ok) continue;
      const ds = r.value.source.datasets[0];
      if (!ds) continue;
      const headers = ds.fields.map((f) => f.displayName);
      const data = r.value.rows.find((x) => x.datasetId === ds.id)?.rows ?? [];
      const grid = { sheet: sheet.name, rows: [headers, ...data.map((row) => row.map((c) => c ?? ''))] };
      if (firstSeen.length === 0) {
        firstSeen = headers;
        firstGrid = grid;
      }
      if (hasTableAndField(headers)) return { ok: true, value: grid };
    }
  }
  if (options.lenient && firstGrid) return { ok: true, value: firstGrid };
  return notFound(fileName, firstSeen);
}
