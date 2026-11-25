import {
  SourceDefinitionSchema,
  type DataType,
  type Diagnostic,
  type Result,
  type SourceDefinition,
  type SourceField,
} from '@mms/mapping-core';
import { diag } from './common.js';
import { parseCsvText } from './csv.js';

export interface DictionaryEntry {
  table: string;
  field: string;
  /** Order key from the dictionary. Entries are matched by order, not by the raw number. */
  position: number;
  isKey: boolean;
  mandatory: boolean;
  rollName?: string;
  checkTable?: string;
  nativeType?: string;
  length?: number;
  /** Text shown to people, when the file has one. */
  description?: string;
  decimals?: number;
  /** The type as the file names it (for example CHAR), when it has one. */
  typeName?: string;
  datatype: DataType;
}

export interface FieldDictionary {
  entries: DictionaryEntry[];
}

/** Column names in the dictionary file. Defaults follow the SAP DD03L export; all are configurable. */
export interface DictionaryColumns {
  table: string;
  field: string;
  position: string;
  key: string;
  mandatory: string;
  rollName: string;
  checkTable: string;
  nativeType: string;
  length: string;
  description: string;
  decimals: string;
  typeName: string;
  /** The length meant for people. When the file has both, this one wins over `length`. */
  userLength: string;
}

export const DEFAULT_DICTIONARY_COLUMNS: DictionaryColumns = {
  table: 'TABNAME',
  field: 'FIELDNAME',
  position: 'POSITION',
  key: 'KEYFLAG',
  mandatory: 'MANDATORY',
  rollName: 'ROLLNAME',
  checkTable: 'CHECKTABLE',
  nativeType: 'INTTYPE',
  length: 'INTLEN',
  description: 'DDTEXT',
  decimals: 'DECIMALS',
  typeName: 'DATATYPE',
  userLength: 'LENG',
};

/** Header names, per role, that other systems and exports use. The first one present in a file wins. */
export const DICTIONARY_ALIASES: Record<keyof DictionaryColumns, readonly string[]> = {
  table: ['TABNAME', 'Table', 'Table Name', 'Source Table'],
  field: ['FIELDNAME', 'Field', 'Field Name', 'Column', 'Column Name'],
  position: ['POSITION', 'Position', 'Order'],
  key: ['KEYFLAG', 'Key', 'Is Key'],
  mandatory: ['MANDATORY', 'Mandatory', 'Required'],
  rollName: ['ROLLNAME', 'Data Element'],
  checkTable: ['CHECKTABLE', 'Check Table'],
  nativeType: ['INTTYPE'],
  length: ['INTLEN'],
  description: ['DDTEXT', 'Description', 'Text', 'Field Description'],
  decimals: ['DECIMALS', 'Decimals', 'Decimal'],
  typeName: ['DATATYPE', 'Data Type', 'Type'],
  userLength: ['LENG', 'Length', 'Field Length'],
};

/** Which header means what, found by alias (case and spaces ignored). `missing` names a required role not found. */
export function detectDictionaryColumns(headers: readonly string[]): {
  columns: Partial<DictionaryColumns>;
  missing: ('table' | 'field')[];
} {
  const norm = (s: string): string => s.trim().toUpperCase();
  const present = new Map(headers.map((h) => [norm(h), h.trim()]));
  const columns: Partial<DictionaryColumns> = {};
  for (const role of Object.keys(DICTIONARY_ALIASES) as (keyof DictionaryColumns)[]) {
    const hit = DICTIONARY_ALIASES[role].map(norm).find((a) => present.has(a));
    if (hit !== undefined) columns[role] = present.get(hit)!;
  }
  const missing = (['table', 'field'] as const).filter((r) => columns[r] === undefined);
  return { columns, missing };
}

const NATIVE_TO_DATATYPE: Record<string, DataType> = {
  C: 'string',
  N: 'string',
  D: 'date',
  T: 'time',
  I: 'integer',
  b: 'integer',
  s: 'integer',
  '8': 'integer',
  P: 'decimal',
  F: 'decimal',
  a: 'decimal',
  e: 'decimal',
};

export interface DictionaryImportOptions {
  columns?: Partial<DictionaryColumns>;
  delimiter?: string;
}

export interface ImportedDictionary {
  dictionary: FieldDictionary;
  diagnostics: Diagnostic[];
}

const isFlag = (v: string | null | undefined): boolean =>
  v !== null && v !== undefined && v.trim() !== '';

export function importFieldDictionary(
  text: string,
  options: DictionaryImportOptions = {},
): Result<ImportedDictionary> {
  const parsed = parseCsvText(text, options.delimiter ?? ',');
  if (!parsed.ok) return { ok: false, issues: [diag('error', parsed.code, parsed.message)] };
  return importFieldDictionaryRows(
    parsed.rows.map((r) => r.cells),
    options.columns ? { columns: options.columns } : {},
  );
}

/**
 * Reads a dictionary from rows (the first is the header). Columns come from the defaults, then from the aliases a
 * file uses, then from `options.columns`.
 */
export function importFieldDictionaryRows(
  rows: readonly (readonly (string | null)[])[],
  options: { columns?: Partial<DictionaryColumns> } = {},
): Result<ImportedDictionary> {
  const [headerCells, ...dataCells] = rows;
  const header = headerCells ? { cells: headerCells } : undefined;
  const data = dataCells.map((cells) => ({ cells }));
  const detected = detectDictionaryColumns((headerCells ?? []).map((h) => h ?? '')).columns;
  const cols = { ...DEFAULT_DICTIONARY_COLUMNS, ...detected, ...options.columns };
  // An explicit length column is the user's choice: the default user-facing length must not override it.
  if (options.columns?.length !== undefined && options.columns.userLength === undefined) cols.userLength = '(none)';
  if (!header)
    return {
      ok: false,
      issues: [diag('error', 'DICT_EMPTY', 'The dictionary file contains no header row.')],
    };
  const index = new Map(header.cells.map((h, i) => [(h ?? '').trim().toUpperCase(), i]));
  const at = (name: string): number | undefined => index.get(name.toUpperCase());
  const tableCol = at(cols.table);
  const fieldCol = at(cols.field);
  if (tableCol === undefined || fieldCol === undefined) {
    return {
      ok: false,
      issues: [
        diag(
          'error',
          'DICT_COLUMN_MISSING',
          `The dictionary needs the columns "${cols.table}" and "${cols.field}".`,
        ),
      ],
    };
  }
  const [posCol, keyCol, mandCol, rollCol, checkCol, typeCol, lenCol, descCol, decCol, typeNameCol, userLenCol] = [
    cols.position,
    cols.key,
    cols.mandatory,
    cols.rollName,
    cols.checkTable,
    cols.nativeType,
    cols.length,
    cols.description,
    cols.decimals,
    cols.typeName,
    cols.userLength,
  ].map(at);

  const diagnostics: Diagnostic[] = [];
  const entries: DictionaryEntry[] = [];
  data.forEach((row, n) => {
    const get = (c: number | undefined): string | null =>
      c === undefined ? null : (row.cells[c] ?? null);
    const table = get(tableCol)?.trim();
    const field = get(fieldCol)?.trim();
    if (!table && !field) {
      diagnostics.push(
        diag('info', 'DICT_BLANK_ROW', `Dictionary row ${n + 1} is blank and was skipped.`, {
          sourceRow: n + 1,
        }),
      );
      return;
    }
    if (!table || !field) {
      diagnostics.push(
        diag(
          'warning',
          'DICT_INCOMPLETE_ROW',
          `Dictionary row ${n + 1} lacks a table or field name and was skipped.`,
          { sourceRow: n + 1 },
        ),
      );
      return;
    }
    if (field.startsWith('.')) {
      diagnostics.push(
        diag(
          'info',
          'DICT_PSEUDO_FIELD_SKIPPED',
          `${table}: "${field}" is a structure include, not a data column. It was skipped.`,
          { sourceRow: n + 1 },
        ),
      );
      return;
    }
    const nativeType = get(typeCol)?.trim() || undefined;
    const internalRaw = get(lenCol)?.trim() ?? '';
    const internal = internalRaw === '' ? Number.NaN : Number(internalRaw);
    const shown = Number(get(userLenCol));
    // The length meant for people wins over the internal one.
    const hasShown = get(userLenCol)?.trim() !== undefined && get(userLenCol)?.trim() !== '' && Number.isFinite(shown);
    const length = hasShown ? shown : internal;
    const hasLength = hasShown || Number.isFinite(internal);
    const description = get(descCol)?.trim();
    const decimals = Number(get(decCol));
    const typeName = get(typeNameCol)?.trim();
    const positionRaw = get(posCol)?.trim() ?? '';
    const position = positionRaw === '' ? Number.NaN : Number(positionRaw);
    const rollName = get(rollCol)?.trim();
    const checkTable = get(checkCol)?.trim();
    entries.push({
      table,
      field,
      position: Number.isFinite(position) ? position : n + 1,
      isKey: isFlag(get(keyCol)),
      mandatory: isFlag(get(mandCol)),
      ...(rollName ? { rollName } : {}),
      ...(checkTable ? { checkTable } : {}),
      ...(nativeType ? { nativeType } : {}),
      ...(hasLength ? { length } : {}),
      ...(description ? { description } : {}),
      ...(get(decCol)?.trim() && Number.isFinite(decimals) ? { decimals } : {}),
      ...(typeName ? { typeName } : {}),
      datatype: (nativeType && NATIVE_TO_DATATYPE[nativeType]) || 'unknown',
    });
  });
  return { ok: true, value: { dictionary: { entries }, diagnostics } };
}

export interface ApplyDictionaryOptions {
  /** Dataset id to dictionary table name, when the dataset name differs from the table. */
  datasetTables?: Record<string, string>;
}

/**
 * Enriches fields by column order: the Nth column of a dataset is the Nth dictionary field of its table
 * (include placeholders already removed). Display names are never replaced. Datasets without a dictionary
 * table are left as they are.
 */
export function applyFieldDictionary(
  source: SourceDefinition,
  dictionary: FieldDictionary,
  options: ApplyDictionaryOptions = {},
): { source: SourceDefinition; diagnostics: Diagnostic[] } {
  const diagnostics: Diagnostic[] = [];
  const datasets = source.datasets.map((ds) => {
    const table = (options.datasetTables?.[ds.id] ?? ds.name).toUpperCase();
    const entries = dictionary.entries
      .map((e, i) => ({ e, i }))
      .filter(({ e }) => e.table.toUpperCase() === table)
      .sort((a, b) => a.e.position - b.e.position || a.i - b.i)
      .map(({ e }) => e);
    const ctx = { datasetId: ds.id };
    if (entries.length === 0) {
      diagnostics.push(
        diag(
          'info',
          'DICT_TABLE_NOT_FOUND',
          `No dictionary entries for "${ds.name}". The dataset keeps its imported field information.`,
          ctx,
        ),
      );
      return ds;
    }
    const names = entries.map((e) => e.field);
    const dupNames = names.filter((n, i) => names.indexOf(n) !== i);
    const positions = entries.map((e) => e.position);
    const dupPos = positions.filter((p, i) => positions.indexOf(p) !== i);
    if (dupNames.length > 0 || dupPos.length > 0) {
      diagnostics.push(
        diag(
          'warning',
          'DICT_AMBIGUOUS',
          `The dictionary for "${ds.name}" is ambiguous (repeated ${dupNames.length > 0 ? `field ${dupNames[0]}` : `position ${dupPos[0]}`}). The dataset was not enriched.`,
          ctx,
        ),
      );
      return ds;
    }
    if (entries.length !== ds.fields.length) {
      const unmatchedEntries = entries.slice(ds.fields.length).map((e) => e.field);
      const unmatchedCols = ds.fields.slice(entries.length).map((f) => f.displayName);
      diagnostics.push(
        diag(
          'warning',
          'DICT_COLUMN_COUNT_MISMATCH',
          `"${ds.name}" has ${ds.fields.length} columns but the dictionary lists ${entries.length} fields. Matching by order may be misaligned.`,
          {
            ...ctx,
            technicalDetails: [
              unmatchedEntries.length
                ? `Dictionary fields without a column: ${unmatchedEntries.join(', ')}`
                : '',
              unmatchedCols.length
                ? `Columns without a dictionary field: ${unmatchedCols.join(', ')}`
                : '',
            ]
              .filter(Boolean)
              .join('. '),
          },
        ),
      );
    }
    const fields = ds.fields.map((f, i): SourceField => {
      const e = entries[i];
      if (!e) return f;
      return {
        ...f,
        technicalName: e.field,
        datatype: f.datatype === 'unknown' ? e.datatype : f.datatype,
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
      };
    });
    return { ...ds, fields };
  });
  return { source: SourceDefinitionSchema.parse({ ...source, datasets }), diagnostics };
}

/** Adds a newly read dictionary to what is already loaded: tables in the new one replace the old ones, the rest stay. */
export function mergeDictionary(
  existing: FieldDictionary | undefined,
  incoming: FieldDictionary,
): FieldDictionary {
  const replaced = new Set(incoming.entries.map((e) => e.table.toUpperCase()));
  const kept = (existing?.entries ?? []).filter((e) => !replaced.has(e.table.toUpperCase()));
  return { entries: [...kept, ...incoming.entries] };
}
