import type { ImportedSource } from '@mms/file-import';
import type { SourceDataset, SourceValue } from '@mms/mapping-core';

/** What happened when one file met one table. Names, not ids, so the user can read it. */
export interface AttachReport {
  matched: { field: string; column: string }[];
  missing: string[];
  extra: string[];
}

export interface IncomingTable {
  fields: readonly { id: string; displayName: string; technicalName?: string | undefined }[];
  rows: readonly (readonly SourceValue[])[];
}

export type AlignResult =
  | { ok: true; rows: SourceValue[][]; report: AttachReport }
  | { ok: false; report: AttachReport };

const norm = (s: string | undefined): string => (s ?? '').toLowerCase().replace(/[\s_-]+/g, '');

/**
 * Put the rows of a file into the order of a table's fields, matching columns by name: the technical name
 * first, then the display name, ignoring case, spaces and underscores. Order in the file never matters.
 * A column can serve one field only (the first match wins). `overrides` maps an incoming field id to a
 * target field id, chosen by hand. Refuses when no column matches at all.
 */
export function alignToDataset(
  dataset: SourceDataset,
  incoming: IncomingTable,
  overrides: Readonly<Record<string, string>> = {},
): AlignResult {
  const label = (f: { displayName: string; technicalName?: string | undefined }): string =>
    f.technicalName || f.displayName;
  const used = new Set<number>();
  const pick = new Map<string, number>(); // target field id -> column index

  incoming.fields.forEach((c, i) => {
    const target = overrides[c.id];
    if (target && dataset.fields.some((f) => f.id === target) && !pick.has(target)) {
      pick.set(target, i);
      used.add(i);
    }
  });
  for (const pass of ['technicalName', 'displayName'] as const) {
    for (const f of dataset.fields) {
      if (pick.has(f.id)) continue;
      const want = norm(f[pass]);
      if (!want) continue;
      const i = incoming.fields.findIndex(
        (c, k) => !used.has(k) && (norm(c.technicalName) === want || norm(c.displayName) === want),
      );
      if (i >= 0) {
        pick.set(f.id, i);
        used.add(i);
      }
    }
  }

  const report: AttachReport = {
    matched: dataset.fields
      .filter((f) => pick.has(f.id))
      .map((f) => ({ field: label(f), column: incoming.fields[pick.get(f.id)!]!.displayName })),
    missing: dataset.fields.filter((f) => !pick.has(f.id)).map(label),
    extra: incoming.fields.filter((_, i) => !used.has(i)).map((c) => c.displayName),
  };
  if (pick.size === 0) return { ok: false, report };
  const order = dataset.fields.map((f) => pick.get(f.id));
  return {
    ok: true,
    report,
    rows: incoming.rows.map((row) => order.map((i) => (i === undefined ? null : (row[i] ?? null)))),
  };
}

export interface TableMatch {
  incomingId: string;
  incomingName: string;
  /** The dataset of the project the file goes to; none when no table has this name. */
  datasetId?: string;
}

/**
 * Which table each dataset of a read file belongs to, by name (case ignored). Tables built from structure
 * win over files read earlier, so data never creates a second table with the same name.
 */
export function matchTables(
  datasets: readonly { id: string; name: string }[],
  incoming: readonly { id: string; name: string }[],
): TableMatch[] {
  const byName = new Map<string, string>();
  for (const d of [...datasets].reverse()) byName.set(d.name.toLowerCase(), d.id);
  for (const d of datasets) if (d.id.startsWith('ds-struct-')) byName.set(d.name.toLowerCase(), d.id);
  return incoming.map((i) => {
    const id = byName.get(i.name.toLowerCase());
    return { incomingId: i.id, incomingName: i.name, ...(id ? { datasetId: id } : {}) };
  });
}

/** One dataset of a read file as columns and rows, in the file's own column order. */
export function incomingTable(imported: ImportedSource, incomingId: string): IncomingTable | undefined {
  const ds = imported.source.datasets.find((d) => d.id === incomingId);
  const read = imported.rows.find((r) => r.datasetId === incomingId);
  if (!ds || !read) return undefined;
  const cols = ds.fields.map((f) => read.fieldIds.indexOf(f.id));
  return {
    fields: ds.fields.map((f) => ({ id: f.id as string, displayName: f.displayName, technicalName: f.technicalName })),
    rows: read.rows.map((row) => cols.map((c) => (c >= 0 ? (row[c] ?? null) : null))),
  };
}
