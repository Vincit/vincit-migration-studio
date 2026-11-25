import type { DictionaryColumns } from '@mms/file-import';

/** A named choice of which header means what in a structure file, saved so the next file of that kind needs no checking. */
export interface ColumnTemplate {
  name: string;
  columns: Partial<DictionaryColumns>;
}

/** The first template whose Table and Field headers are both in the file (case ignored). */
export function matchTemplate(
  headers: readonly string[],
  templates: readonly ColumnTemplate[],
): ColumnTemplate | undefined {
  const have = new Set(headers.map((h) => h.trim().toUpperCase()));
  const has = (h: string | undefined): boolean => h !== undefined && have.has(h.trim().toUpperCase());
  return templates.find((t) => has(t.columns.table) && has(t.columns.field));
}

/** The template's columns, limited to the roles whose header is in this file; detection fills the rest. */
export function applyTemplate(headers: readonly string[], template: ColumnTemplate): Partial<DictionaryColumns> {
  const have = new Set(headers.map((h) => h.trim().toUpperCase()));
  const out: Partial<DictionaryColumns> = {};
  for (const [role, header] of Object.entries(template.columns) as [keyof DictionaryColumns, string | undefined][]) {
    if (header !== undefined && have.has(header.trim().toUpperCase())) out[role] = header;
  }
  return out;
}
