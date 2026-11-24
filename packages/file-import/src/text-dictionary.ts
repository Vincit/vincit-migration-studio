import { detectDelimiter, parseCsvText } from './csv.js';

/** Descriptions from the SAP text tables DD02T (table texts) and DD03T (field texts). Names and texts only, no data. */
export interface TextDictionary {
  /** Table name (upper case) to its text. */
  tables: Record<string, string>;
  /** `TABLE.FIELD` (upper case) to its text. */
  fields: Record<string, string>;
}

export type TextDictionaryResult =
  | { ok: true; value: TextDictionary }
  | { ok: false; message: string };

const norm = (s: unknown): string => String(s ?? '').trim().toUpperCase();

/**
 * Reads a DD03T or DD02T export (CSV). Needs TABNAME and DDTEXT; FIELDNAME makes it a field text file.
 * With a DDLANGUAGE column the English text (E) wins; otherwise the first text for a name is kept.
 */
export function importTextDictionary(text: string): TextDictionaryResult {
  const parsed = parseCsvText(text, detectDelimiter(text));
  if (!parsed.ok) return { ok: false, message: parsed.message };
  const [head, ...body] = parsed.rows;
  if (!head) return { ok: false, message: 'The file is empty.' };
  const cols = head.cells.map(norm);
  const tab = cols.indexOf('TABNAME');
  const txt = cols.indexOf('DDTEXT');
  const fld = cols.indexOf('FIELDNAME');
  const lang = cols.indexOf('DDLANGUAGE');
  if (tab < 0 || txt < 0) {
    return { ok: false, message: 'Expected the columns TABNAME and DDTEXT (a DD02T or DD03T export).' };
  }
  const out: TextDictionary = { tables: {}, fields: {} };
  const seen = new Set<string>();
  for (const { cells } of body) {
    const table = norm(cells[tab]);
    const description = String(cells[txt] ?? '').trim();
    if (table === '' || description === '') continue;
    const field = fld >= 0 ? norm(cells[fld]) : '';
    const key = field === '' ? table : `${table}.${field}`;
    const english = lang < 0 || norm(cells[lang]) === 'E' || norm(cells[lang]) === 'EN';
    if (seen.has(key) && !english) continue;
    seen.add(key);
    if (field === '') out.tables[table] = description;
    else out.fields[key] = description;
  }
  if (Object.keys(out.tables).length + Object.keys(out.fields).length === 0) {
    return { ok: false, message: 'The file has no texts.' };
  }
  return { ok: true, value: out };
}
