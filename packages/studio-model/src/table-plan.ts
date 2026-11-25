import { z } from 'zod';

/**
 * The Extract Table List: which source tables a target needs, found by Claude or uploaded by the user.
 * Saved with the project (optional, old files load unchanged). It holds names and structure only, never row data.
 */
export const TablePlanTableSchema = z.strictObject({
  table: z.string().min(1),
  description: z.string(),
  category: z.string().optional(),
  purpose: z.string().optional(),
  keyFields: z.array(z.string()),
  fieldsToExtract: z.array(z.string()),
  selection: z.string().optional(),
  joinTo: z.array(z.string()),
  usedBy: z.array(z.string()),
  sources: z.array(z.strictObject({ title: z.string(), url: z.string() })),
});
export type TablePlanTable = z.infer<typeof TablePlanTableSchema>;

export const TablePlanSchema = z.strictObject({
  /** `claude` = proposed by the CLI bridge, `upload` = read from a file the user gave. */
  origin: z.enum(['claude', 'upload']),
  /** `proposed` until the user accepts the list. */
  status: z.enum(['proposed', 'accepted']),
  tables: z.array(TablePlanTableSchema),
  createdAt: z.string(),
});
export type TablePlan = z.infer<typeof TablePlanSchema>;

export const TABLE_PLAN_COLUMNS = [
  'Order',
  'Category',
  'Table',
  'Description',
  'Purpose',
  'Key Fields',
  'Fields to Extract',
  'Suggested Selection',
  'Join To',
  'Used By',
] as const;

const splitList = (v: unknown): string[] =>
  String(v ?? '')
    .split(/[,;\n]/)
    .map((s) => s.trim())
    .filter((s) => s !== '');

/** Finds a value by header, ignoring case and anything in brackets, so "Fields to Extract (SE16N)" matches. */
function pick(row: Readonly<Record<string, unknown>>, ...names: string[]): unknown {
  const norm = (s: string): string =>
    s
      .replace(/\(.*?\)/g, '')
      .trim()
      .toLowerCase();
  const wanted = names.map(norm);
  for (const [k, v] of Object.entries(row)) if (wanted.includes(norm(k))) return v;
  return undefined;
}

export type TablePlanReadResult =
  | { ok: true; plan: TablePlan }
  | { ok: false; error: string };

/**
 * Reads an uploaded table list from rows keyed by header (an Excel sheet such as ECC_Extract_Table_List, or a CSV).
 * Header names are matched loosely; "Mapping Sheets Used" is read as "Used By".
 */
export function tablePlanFromRows(
  rows: readonly Readonly<Record<string, unknown>>[],
  at: string,
): TablePlanReadResult {
  if (rows.some((r) => pick(r, 'Sheet Name') !== undefined && (pick(r, 'Target Field') !== undefined || pick(r, 'SAP Field') !== undefined))) {
    return {
      ok: false,
      error:
        'This is a suggestions sheet (it has Sheet Name and Target Field), not a list of tables. Use Upload my corrections.',
    };
  }
  const tables: TablePlanTable[] = [];
  for (const row of rows) {
    const table = String(pick(row, 'Table', 'ECC Table', 'Source Table') ?? '').trim();
    if (table === '') continue;
    const optional = (v: unknown): string | undefined => {
      const s = String(v ?? '').trim();
      return s === '' ? undefined : s;
    };
    const category = optional(pick(row, 'Category'));
    const purpose = optional(pick(row, 'Purpose'));
    const selection = optional(pick(row, 'Suggested Selection', 'Selection'));
    const fresh: TablePlanTable = {
      table,
      description: String(pick(row, 'Description') ?? '').trim(),
      ...(category !== undefined ? { category } : {}),
      ...(purpose !== undefined ? { purpose } : {}),
      keyFields: splitList(pick(row, 'Key Fields')),
      fieldsToExtract: splitList(pick(row, 'Fields to Extract', 'Fields')),
      ...(selection !== undefined ? { selection } : {}),
      joinTo: splitList(pick(row, 'Join To')),
      usedBy: splitList(pick(row, 'Used By', 'Mapping Sheets Used')),
      sources: [],
    };
    const at = tables.findIndex((t) => t.table.toUpperCase() === table.toUpperCase());
    if (at < 0) {
      tables.push(fresh);
      continue;
    }
    // The same table on several rows (a per-field sheet, for example) is one table.
    const have = tables[at]!;
    const union = (a: string[], b: string[]): string[] => [...new Set([...a, ...b])];
    tables[at] = {
      ...have,
      description: have.description !== '' ? have.description : fresh.description,
      keyFields: union(have.keyFields, fresh.keyFields),
      fieldsToExtract: union(have.fieldsToExtract, fresh.fieldsToExtract),
      joinTo: union(have.joinTo, fresh.joinTo),
      usedBy: union(have.usedBy, fresh.usedBy),
    };
  }
  if (tables.length === 0) {
    return { ok: false, error: 'No table rows found. Expected a column named Table or ECC Table.' };
  }
  return { ok: true, plan: { origin: 'upload', status: 'proposed', tables, createdAt: at } };
}

/** Rows for the Excel / CSV download, in the same shape tablePlanFromRows reads back. */
export function tablePlanToRows(plan: TablePlan): Record<string, string | number>[] {
  return plan.tables.map((t, i) => ({
    Order: i + 1,
    Category: t.category ?? '',
    Table: t.table,
    Description: t.description,
    Purpose: t.purpose ?? '',
    'Key Fields': t.keyFields.join(', '),
    'Fields to Extract': t.fieldsToExtract.join(', '),
    'Suggested Selection': t.selection ?? '',
    'Join To': t.joinTo.join(', '),
    'Used By': t.usedBy.join(', '),
  }));
}

/** Reads a table plan JSON file (the download, or an edited copy). */
export function parseTablePlanJson(text: string): TablePlanReadResult {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    return { ok: false, error: 'The file is not valid JSON.' };
  }
  const r = TablePlanSchema.safeParse(doc);
  return r.success ? { ok: true, plan: r.data } : { ok: false, error: z.prettifyError(r.error) };
}

/** Which tables the user still has to load, given the table names already in Sources. */
export function missingTables(plan: TablePlan, loaded: readonly string[]): string[] {
  const have = new Set(loaded.map((n) => n.toUpperCase()));
  return plan.tables.map((t) => t.table).filter((n) => !have.has(n.toUpperCase()));
}

/** The structure-only request the bridge's find-source-tables job takes. Names, types and lengths, never data. */
export interface FindTablesRequest {
  entity: string;
  system: string;
  scope?: string;
  target: {
    name: string;
    sheets: {
      name: string;
      fields: {
        name: string;
        description?: string;
        type?: string;
        length?: number;
        required?: boolean;
      }[];
    }[];
  };
}

export function buildFindTablesRequest(
  target: {
    name: string;
    structures: readonly {
      displayName: string;
      fields: readonly {
        displayName: string;
        technicalName?: string | undefined;
        description?: string | undefined;
        datatype: string;
        length?: number | undefined;
        required: boolean;
      }[];
    }[];
  },
  args: { entity: string; system: string; scope?: string },
): FindTablesRequest {
  return {
    entity: args.entity,
    system: args.system,
    ...(args.scope && args.scope.trim() !== '' ? { scope: args.scope.trim() } : {}),
    target: {
      name: target.name,
      sheets: target.structures
        .filter((s) => s.fields.length > 0)
        .map((s) => ({
          name: s.displayName,
          fields: s.fields.map((f) => ({
            name: f.technicalName ?? f.displayName,
            ...(f.description ? { description: f.description } : {}),
            type: f.datatype,
            ...(f.length !== undefined ? { length: f.length } : {}),
            required: f.required,
          })),
        })),
    },
  };
}

/** Turns the bridge's validated answer into a proposed plan. Anything unexpected is refused. */
export function tablePlanFromClaude(output: unknown, at: string): TablePlanReadResult {
  const r = z
    .strictObject({
      tables: z.array(
        z.strictObject({
          table: z.string().min(1),
          description: z.string(),
          category: z.string().optional(),
          purpose: z.string().optional(),
          keyFields: z.array(z.string()),
          fieldsToExtract: z.array(z.string()),
          selection: z.string().optional(),
          joinTo: z.array(z.string()),
          usedBy: z.array(z.string()),
          sources: z.array(z.strictObject({ title: z.string(), url: z.string() })),
        }),
      ),
    })
    .safeParse(output);
  if (!r.success) return { ok: false, error: z.prettifyError(r.error) };
  return {
    ok: true,
    plan: { origin: 'claude', status: 'proposed', tables: r.data.tables, createdAt: at },
  };
}
