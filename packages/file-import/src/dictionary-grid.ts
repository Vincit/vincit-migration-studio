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

/** How many rows from the top are searched for the header, so a title above it is fine. */
const HEADER_SEARCH_ROWS = 5;

const extensionOf = (name: string): string => name.slice(name.lastIndexOf('.') + 1).toLowerCase();
const hasTableAndField = (headers: readonly string[]): boolean => detectDictionaryColumns(headers).missing.length === 0;
/** Cells with real content. The importer's own names for blank headers ("Column 2") do not count. */
const filled = (row: readonly string[]): number =>
  row.filter((c) => c.trim() !== '' && !/^Column \d+$/.test(c.trim())).length;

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
 * From rows (any header position within the first few), the grid starting at the row with a Table and a Field
 * header. In lenient mode, when no row has them, the first row with at least two filled cells is taken as the
 * header so the user can still say which column is which.
 */
function pick(rows: string[][], lenient: boolean): { grid: string[][] } | { seen: string[]; fallback?: string[][] } {
  const top = rows.slice(0, HEADER_SEARCH_ROWS);
  const at = top.findIndex((r) => hasTableAndField(r.map((c) => c.trim())));
  const trimHeader = (r: string[][]): string[][] => [r[0]!.map((c) => c.trim()), ...r.slice(1)];
  if (at >= 0) return { grid: trimHeader(rows.slice(at)) };
  const guess = Math.max(0, top.findIndex((r) => filled(r) >= 2));
  const seen = (rows[guess] ?? []).map((c) => c.trim()).filter((c) => c !== '');
  return lenient && rows[guess] ? { seen, fallback: trimHeader(rows.slice(guess)) } : { seen };
}

/**
 * Reads a structure file (csv or xlsx) into rows with the header first. For xlsx the first visible sheet that has
 * a Table and a Field header (within its first five rows) is used. Each sheet is read once.
 */
export function dictionaryGridFromBytes(
  fileName: string,
  bytes: Uint8Array,
  options: { lenient?: boolean } = {},
): Result<DictionaryGrid> {
  const ext = extensionOf(fileName);
  const lenient = options.lenient === true;
  if (ext === 'csv') {
    const body = strFromU8(bytes);
    const parsed = parseCsvText(body, detectDelimiter(body));
    if (!parsed.ok) return { ok: false, issues: [diag('error', parsed.code, parsed.message)] };
    const found = pick(parsed.rows.map((r) => r.cells.map((c) => c ?? '')), lenient);
    if ('grid' in found) return { ok: true, value: { rows: found.grid } };
    return found.fallback ? { ok: true, value: { rows: found.fallback } } : notFound(fileName, found.seen);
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
  let firstFallback: DictionaryGrid | undefined;
  for (const sheet of sheets.value.filter((s) => !s.hidden)) {
    const r = importXlsx(bytes, { fileName, sheets: [sheet.name] });
    if (!r.ok) continue;
    const ds = r.value.source.datasets[0];
    if (!ds) continue;
    const data = r.value.rows.find((x) => x.datasetId === ds.id)?.rows ?? [];
    const rows = [ds.fields.map((f) => f.displayName), ...data.map((row) => row.map((c) => c ?? ''))];
    const found = pick(rows, lenient);
    if ('grid' in found) return { ok: true, value: { sheet: sheet.name, rows: found.grid } };
    if (firstSeen.length === 0) firstSeen = found.seen;
    if (!firstFallback && found.fallback) firstFallback = { sheet: sheet.name, rows: found.fallback };
  }
  if (firstFallback) return { ok: true, value: firstFallback };
  return notFound(fileName, firstSeen);
}
