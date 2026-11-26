import { SourceDefinitionSchema } from '@mms/mapping-core';
import { slug, type ImportedSource } from './common.js';
import type { FieldDictionary } from './dictionary.js';

/** The source the structure-built datasets live in. One id, so building again replaces them. */
export const STRUCTURE_SOURCE_ID = 'src-source-structure';
/** Ids of datasets built from structure start with this. */
export const STRUCTURE_DATASET_PREFIX = 'ds-struct-';
export const isStructureDataset = (id: string): boolean => id.startsWith(STRUCTURE_DATASET_PREFIX);

/**
 * Source datasets built from a structure alone: one per table, fields in position order, no rows. Mapping needs
 * only this; real data can be attached later. With `tables` only those tables are built (case ignored); a table
 * that is not in the dictionary gives no dataset.
 */
export function sourceFromDictionary(dictionary: FieldDictionary, tables?: readonly string[]): ImportedSource {
  const wanted = tables ? new Set(tables.map((t) => t.toUpperCase())) : undefined;
  const order: string[] = [];
  const byTable = new Map<string, FieldDictionary['entries']>();
  dictionary.entries.forEach((e) => {
    const key = e.table.toUpperCase();
    if (wanted && !wanted.has(key)) return;
    if (!byTable.has(key)) {
      byTable.set(key, []);
      order.push(key);
    }
    byTable.set(key, [...byTable.get(key)!, e]);
  });
  const datasets = order.map((key) => {
    const entries = [...byTable.get(key)!]
      .map((e, i) => ({ e, i }))
      .sort((a, b) => a.e.position - b.e.position || a.i - b.i)
      .map(({ e }) => e);
    const name = entries[0]!.table;
    const base = slug(name);
    const dsId = `${STRUCTURE_DATASET_PREFIX}${base}`;
    // Field ids follow the field name, not its position, so a changed structure keeps the ids mappings point at.
    const used = new Set<string>();
    const fieldId = (name: string): string => {
      let id = `f-struct-${base}-${slug(name)}`;
      for (let k = 2; used.has(id); k++) id = `f-struct-${base}-${slug(name)}-${k}`;
      used.add(id);
      return id;
    };
    const fields = entries.map((e) => ({
      id: fieldId(e.field),
      datasetId: dsId,
      displayName: e.field,
      technicalName: e.field,
      ...(e.description ? { description: e.description } : {}),
      datatype: e.datatype,
      ...(e.nativeType ? { nativeType: e.nativeType } : {}),
      ...(e.length !== undefined ? { length: e.length } : {}),
      isKey: e.isKey,
      nullable: !e.mandatory,
      ...(e.rollName || e.checkTable
        ? {
            reference: {
              ...(e.rollName ? { rollName: e.rollName } : {}),
              ...(e.checkTable ? { checkTable: e.checkTable } : {}),
            },
          }
        : {}),
    }));
    return { id: dsId, sourceId: STRUCTURE_SOURCE_ID, name, displayName: name, fields };
  });
  const source = SourceDefinitionSchema.parse({
    id: STRUCTURE_SOURCE_ID,
    name: 'Source structure',
    sourceType: 'xlsx',
    location: { kind: 'localFile', path: 'source-structure' },
    datasets,
  });
  return { source, rows: [], diagnostics: [] };
}
