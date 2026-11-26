import { z } from 'zod';

/** A target field as Claude may see it: structure only, never data. */
const TargetField = z
  .object({
    name: z.string().min(1),
    description: z.string().optional(),
    type: z.string().optional(),
    length: z.number().int().nonnegative().optional(),
    required: z.boolean().optional(),
  })
  .strict();

const TargetSheet = z
  .object({
    name: z.string().min(1),
    fields: z.array(TargetField).min(1),
  })
  .strict();

export const FindSourceTablesInput = z
  .object({
    entity: z.string().min(1),
    system: z.string().min(1),
    scope: z.string().optional(),
    target: z.object({ name: z.string().min(1), sheets: z.array(TargetSheet).min(1) }).strict(),
  })
  .strict();
export type FindSourceTablesInput = z.infer<typeof FindSourceTablesInput>;

const Source = z.object({ title: z.string().min(1), url: z.string().min(1) }).strict();

export const TABLE_CATEGORIES = ['master', 'balances', 'transactions', 'config', 'text', 'check'] as const;

const SourceTable = z
  .object({
    table: z.string().min(1),
    description: z.string(),
    category: z.enum(TABLE_CATEGORIES),
    purpose: z.string().optional(),
    keyFields: z.array(z.string()),
    fieldsToExtract: z.array(z.string()),
    selection: z.string().optional(),
    joinTo: z.array(z.string()),
    usedBy: z.array(z.string()),
    sources: z.array(Source),
  })
  .strict();

export const FindSourceTablesOutput = z.object({ tables: z.array(SourceTable).min(1) }).strict();
export type FindSourceTablesOutput = z.infer<typeof FindSourceTablesOutput>;

// ---------------------------------------------------------------- propose-mapping

const SourceField = z
  .object({
    name: z.string().min(1),
    description: z.string().optional(),
    type: z.string().optional(),
    length: z.number().int().nonnegative().optional(),
    isKey: z.boolean().optional(),
  })
  .strict();

const SourceTableInput = z
  .object({
    table: z.string().min(1),
    description: z.string().optional(),
    usedBy: z.array(z.string()).optional(),
    fields: z.array(SourceField).min(1),
  })
  .strict();

export const ProposeMappingInput = z
  .object({
    entity: z.string().min(1),
    system: z.string().min(1),
    target: z.object({ name: z.string().min(1), sheets: z.array(TargetSheet).min(1) }).strict(),
    sourceTables: z.array(SourceTableInput).min(1),
  })
  .strict();
export type ProposeMappingInput = z.infer<typeof ProposeMappingInput>;

export const PROPOSAL_KINDS = ['direct', 'combine', 'constant', 'lookup', 'none'] as const;

const ProposalItem = z
  .object({
    sheet: z.string().min(1),
    field: z.string().min(1),
    kind: z.enum(PROPOSAL_KINDS),
    sources: z.array(z.object({ table: z.string().min(1), field: z.string().min(1) }).strict()),
    rationale: z.string(),
    note: z.string().optional(),
    citations: z.array(Source).optional(),
  })
  .strict();

export const ProposeMappingOutput = z.object({ items: z.array(ProposalItem).min(1) }).strict();
export type ProposeMappingOutput = z.infer<typeof ProposeMappingOutput>;

/**
 * Every target field is answered exactly once, every named source exists in the structure that was sent,
 * "none" has no sources, and "direct" has exactly one.
 */
export function checkProposeMapping(input: ProposeMappingInput, output: ProposeMappingOutput): string[] {
  const issues: string[] = [];
  const targets = new Set(input.target.sheets.flatMap((s) => s.fields.map((f) => `${s.name}.${f.name}`)));
  const sources = new Set(
    input.sourceTables.flatMap((t) => t.fields.map((f) => `${t.table}.${f.name}`.toUpperCase())),
  );
  const seen = new Set<string>();
  for (const i of output.items) {
    const key = `${i.sheet}.${i.field}`;
    if (!targets.has(key)) issues.push(`"${key}" is not a target field.`);
    else if (seen.has(key)) issues.push(`"${key}" is answered more than once.`);
    seen.add(key);
    if (i.kind === 'none' && i.sources.length > 0) issues.push(`"${key}" is kind none but names sources.`);
    if (i.kind === 'direct' && i.sources.length !== 1) issues.push(`"${key}" is direct and needs exactly one source.`);
    for (const s of i.sources) {
      if (!sources.has(`${s.table}.${s.field}`.toUpperCase())) {
        issues.push(`"${key}" names ${s.table}.${s.field}, which is not in the source structure.`);
      }
    }
  }
  const missing = [...targets].filter((t) => !seen.has(t));
  if (missing.length > 0) {
    issues.push(`No answer for: ${missing.slice(0, 20).join(', ')}${missing.length > 20 ? ` and ${missing.length - 20} more` : ''}.`);
  }
  return issues;
}

// ---------------------------------------------------------------- fill-field-list

const FillRowInput = z
  .object({
    /** Echoed back so every answer is matched to its row. */
    id: z.string().min(1),
    sheet: z.string().min(1),
    group: z.string().optional(),
    description: z.string().min(1),
    importance: z.string().optional(),
    type: z.string().optional(),
    length: z.number().int().nonnegative().optional(),
    decimals: z.number().int().nonnegative().optional(),
    /** The SAP field name in the target template. */
    field: z.string().min(1),
  })
  .strict();

export const FillFieldListInput = z
  .object({
    entity: z.string().min(1),
    system: z.string().min(1),
    scope: z.string().optional(),
    target: z.string().min(1),
    fieldList: z.array(FillRowInput).min(1),
  })
  .strict();
export type FillFieldListInput = z.infer<typeof FillFieldListInput>;

export const FILL_KINDS = ['direct', 'combine', 'constant', 'derived', 'lookup', 'none'] as const;

const FillRowOutput = z
  .object({
    id: z.string().min(1),
    kind: z.enum(FILL_KINDS),
    sources: z.array(z.object({ table: z.string().min(1), field: z.string().min(1) }).strict()),
    confidence: z.enum(['high', 'medium', 'low']),
    comments: z.string(),
  })
  .strict();

export const FillFieldListOutput = z
  .object({
    rows: z.array(FillRowOutput).min(1),
    tables: z.array(z.object({ table: z.string().min(1), description: z.string() }).strict()),
    citations: z.array(Source).optional(),
  })
  .strict();
export type FillFieldListOutput = z.infer<typeof FillFieldListOutput>;

/**
 * Every row answered once, direct has exactly one source, none has none, and every source table used is described.
 * Constants and derived values may have no source; their rule goes in the comments.
 */
export function checkFillFieldList(input: FillFieldListInput, output: FillFieldListOutput): string[] {
  const issues: string[] = [];
  const ids = new Set(input.fieldList.map((r) => r.id));
  const seen = new Set<string>();
  const described = new Set(output.tables.map((t) => t.table.toUpperCase()));
  for (const r of output.rows) {
    if (!ids.has(r.id)) issues.push(`"${r.id}" is not a row of the field list.`);
    else if (seen.has(r.id)) issues.push(`"${r.id}" is answered more than once.`);
    seen.add(r.id);
    if (r.kind === 'none' && r.sources.length > 0) issues.push(`"${r.id}" is kind none but names sources.`);
    if (r.kind === 'direct' && r.sources.length !== 1) issues.push(`"${r.id}" is direct and needs exactly one source.`);
    if ((r.kind === 'constant' || r.kind === 'derived' || r.kind === 'none') && r.comments.trim() === '') {
      issues.push(`"${r.id}" is ${r.kind} and needs a comment that says why or how.`);
    }
    for (const s of r.sources) {
      if (!described.has(s.table.toUpperCase())) issues.push(`Table ${s.table} (used by "${r.id}") is not in the tables list.`);
    }
  }
  const missing = [...ids].filter((i) => !seen.has(i));
  if (missing.length > 0) {
    issues.push(`No answer for: ${missing.slice(0, 20).join(', ')}${missing.length > 20 ? ` and ${missing.length - 20} more` : ''}.`);
  }
  return issues;
}

// ---------------------------------------------------------------- map-assist

const CHAT_ROLES = ['user', 'assistant'] as const;
const CURRENT_KINDS = ['direct', 'constant', 'lookup', 'conditional', 'routine', 'other', 'none'] as const;
const CURRENT_STATUS = ['approved', 'needsReview', 'draft'] as const;

export const MapAssistInput = z
  .object({
    entity: z.string().min(1),
    system: z.string().min(1),
    /** What the user typed. Text, never rows. */
    question: z.string().min(1).max(2000),
    /** The last few messages, oldest first. */
    history: z.array(z.object({ role: z.enum(CHAT_ROLES), text: z.string().max(4000) }).strict()).max(6),
    /** The selected field, or the whole structure when no field is selected. */
    scope: z.object({ sheet: z.string().min(1), field: z.string().min(1).optional() }).strict(),
    target: z.object({ name: z.string().min(1), sheets: z.array(TargetSheet).min(1) }).strict(),
    sourceTables: z.array(SourceTableInput).min(1),
    /** What the mapping says now for the fields in scope, by names. */
    current: z
      .array(
        z
          .object({
            sheet: z.string().min(1),
            field: z.string().min(1),
            kind: z.enum(CURRENT_KINDS),
            sources: z.array(z.object({ table: z.string().min(1), field: z.string().min(1) }).strict()),
            constantText: z.string().optional(),
            status: z.enum(CURRENT_STATUS),
          })
          .strict(),
      )
      .max(200),
  })
  .strict();
export type MapAssistInput = z.infer<typeof MapAssistInput>;

export const CHANGE_ACTIONS = ['setDirect', 'setConstant', 'remove'] as const;

const MapChange = z
  .object({
    sheet: z.string().min(1),
    field: z.string().min(1),
    action: z.enum(CHANGE_ACTIONS),
    source: z.object({ table: z.string().min(1), field: z.string().min(1) }).strict().optional(),
    constantText: z.string().optional(),
    why: z.string(),
  })
  .strict();

export const MapAssistOutput = z.object({ reply: z.string(), changes: z.array(MapChange) }).strict();
export type MapAssistOutput = z.infer<typeof MapAssistOutput>;

/** Every change names a target field that was sent and, for a source, a field that is in the structure. */
export function checkMapAssist(input: MapAssistInput, output: MapAssistOutput): string[] {
  const issues: string[] = [];
  const targets = new Set(input.target.sheets.flatMap((s) => s.fields.map((f) => `${s.name}.${f.name}`.toLowerCase())));
  const sources = new Set(
    input.sourceTables.flatMap((t) => t.fields.map((f) => `${t.table}.${f.name}`.toUpperCase())),
  );
  for (const c of output.changes) {
    const key = `${c.sheet}.${c.field}`;
    if (!targets.has(key.toLowerCase())) issues.push(`"${key}" is not a target field.`);
    if (c.action === 'setDirect') {
      if (!c.source) issues.push(`"${key}": setDirect needs a source.`);
      else if (!sources.has(`${c.source.table}.${c.source.field}`.toUpperCase()))
        issues.push(`"${key}" names ${c.source.table}.${c.source.field}, which is not in the source structure.`);
    }
    if (c.action === 'setConstant' && (c.constantText === undefined || c.constantText.trim() === ''))
      issues.push(`"${key}": setConstant needs constantText.`);
  }
  return issues;
}

export type JobId = 'find-source-tables' | 'propose-mapping' | 'fill-field-list' | 'map-assist';

export interface JobDefinition<I = unknown, O = unknown> {
  readonly id: JobId;
  readonly input: z.ZodType<I>;
  readonly output: z.ZodType<O>;
  /** Mechanical checks on a schema-valid output. Return one message per failure. */
  readonly checks: (input: I, output: O) => string[];
}

/**
 * Every target sheet must be fed by at least one proposed table and every `usedBy` must name a real sheet.
 * Config, text and check tables support value mapping and existence checks, so they may feed no sheet.
 */
export function checkFindSourceTables(
  input: FindSourceTablesInput,
  output: FindSourceTablesOutput,
): string[] {
  const issues: string[] = [];
  const sheets = new Set(input.target.sheets.map((s) => s.name));
  const used = new Set<string>();
  for (const t of output.tables) {
    for (const u of t.usedBy) {
      if (!sheets.has(u)) issues.push(`Table ${t.table} names an unknown target sheet "${u}".`);
      else used.add(u);
    }
    if (t.usedBy.length === 0 && ['master', 'balances', 'transactions'].includes(t.category)) {
      issues.push(`Table ${t.table} is ${t.category} data but feeds no target sheet. Name the sheets it feeds.`);
    }
    for (const k of t.keyFields) {
      if (t.fieldsToExtract.length > 0 && !t.fieldsToExtract.includes(k)) {
        issues.push(`Table ${t.table}: key field ${k} is not in fieldsToExtract.`);
      }
    }
  }
  for (const s of sheets) {
    if (!used.has(s)) issues.push(`Target sheet "${s}" has no source table.`);
  }
  return issues;
}

const findSourceTables: JobDefinition<FindSourceTablesInput, FindSourceTablesOutput> = {
  id: 'find-source-tables',
  input: FindSourceTablesInput,
  output: FindSourceTablesOutput,
  checks: checkFindSourceTables,
};

const proposeMapping: JobDefinition<ProposeMappingInput, ProposeMappingOutput> = {
  id: 'propose-mapping',
  input: ProposeMappingInput,
  output: ProposeMappingOutput,
  checks: checkProposeMapping,
};

const fillFieldList: JobDefinition<FillFieldListInput, FillFieldListOutput> = {
  id: 'fill-field-list',
  input: FillFieldListInput,
  output: FillFieldListOutput,
  checks: checkFillFieldList,
};

const mapAssist: JobDefinition<MapAssistInput, MapAssistOutput> = {
  id: 'map-assist',
  input: MapAssistInput,
  output: MapAssistOutput,
  checks: checkMapAssist,
};

export const JOBS: Readonly<Record<JobId, JobDefinition<never, unknown>>> = {
  'find-source-tables': findSourceTables as unknown as JobDefinition<never, unknown>,
  'propose-mapping': proposeMapping as unknown as JobDefinition<never, unknown>,
  'fill-field-list': fillFieldList as unknown as JobDefinition<never, unknown>,
  'map-assist': mapAssist as unknown as JobDefinition<never, unknown>,
};

export function isJobId(id: string): id is JobId {
  return Object.hasOwn(JOBS, id);
}
