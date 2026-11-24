import type { Project } from '@mms/mapping-core';
import type { FieldDictionary, TextDictionary } from '@mms/file-import';
import type { DescriptionEdits } from './pairing.js';
import type { TablePlan } from './table-plan.js';

export type FieldCheck = 'verified' | 'missing' | 'unchecked';

export interface TableCheck {
  table: string;
  /** Where the real structure came from: the DD03L dictionary, a loaded file's headers, or nowhere yet. */
  structure: 'dictionary' | 'file' | 'none';
  /** Whether the table is loaded as a source (file with at least its headers). */
  loaded: boolean;
  verified: string[];
  missing: string[];
  /** Fields named in the plan, per field. */
  fields: Record<string, FieldCheck>;
}

const up = (s: string): string => s.toUpperCase();

/**
 * Checks the fields Claude (or a list) proposed against the real structures: the dictionary first, then the headers
 * of the loaded table. A field is "missing" only when the real structure is known and does not have it. With no
 * structure the field stays "unchecked", which the screen shows as "check in SE11".
 */
export function verifyTablePlan(
  plan: TablePlan,
  project: Pick<Project, 'sourceDefinitions'>,
  dictionary?: FieldDictionary,
): TableCheck[] {
  const datasets = new Map(
    project.sourceDefinitions.flatMap((s) => s.datasets).map((d) => [up(d.name), d]),
  );
  const dict = new Map<string, Set<string>>();
  for (const e of dictionary?.entries ?? []) {
    const set = dict.get(up(e.table)) ?? new Set<string>();
    set.add(up(e.field));
    dict.set(up(e.table), set);
  }
  return plan.tables.map((t) => {
    const ds = datasets.get(up(t.table));
    const fromDict = dict.get(up(t.table));
    const fromFile = ds
      ? new Set(ds.fields.flatMap((f) => [f.displayName, f.technicalName ?? ''].map(up)))
      : undefined;
    const known = fromDict ?? fromFile;
    const fields: Record<string, FieldCheck> = {};
    const verified: string[] = [];
    const missing: string[] = [];
    for (const f of t.fieldsToExtract) {
      const state: FieldCheck = !known ? 'unchecked' : known.has(up(f)) ? 'verified' : 'missing';
      fields[f] = state;
      if (state === 'verified') verified.push(f);
      if (state === 'missing') missing.push(f);
    }
    return {
      table: t.table,
      structure: fromDict ? 'dictionary' : fromFile ? 'file' : 'none',
      loaded: ds !== undefined,
      verified,
      missing,
      fields,
    };
  });
}

/** Turns DD02T / DD03T texts into description edits for the tables and fields that are loaded. */
export function descriptionEditsFromTexts(
  project: Pick<Project, 'sourceDefinitions'>,
  texts: TextDictionary,
): { edits: DescriptionEdits; tables: number; fields: number } {
  const tables: { datasetId: string; description: string }[] = [];
  const fields: { datasetId: string; fieldId: string; description: string }[] = [];
  for (const d of project.sourceDefinitions.flatMap((s) => s.datasets)) {
    const t = texts.tables[up(d.name)];
    if (t !== undefined) tables.push({ datasetId: d.id, description: t });
    for (const f of d.fields) {
      const name = up(f.technicalName ?? f.displayName);
      const text = texts.fields[`${up(d.name)}.${name}`];
      if (text !== undefined) fields.push({ datasetId: d.id, fieldId: f.id, description: text });
    }
  }
  return { edits: { tables, fields }, tables: tables.length, fields: fields.length };
}
