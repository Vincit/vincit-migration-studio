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

const SourceTable = z
  .object({
    table: z.string().min(1),
    description: z.string(),
    keyFields: z.array(z.string()),
    fieldsToExtract: z.array(z.string()),
    selection: z.string().optional(),
    joinTo: z.array(z.string()),
    usedBy: z.array(z.string()).min(1),
    sources: z.array(Source),
  })
  .strict();

export const FindSourceTablesOutput = z.object({ tables: z.array(SourceTable).min(1) }).strict();
export type FindSourceTablesOutput = z.infer<typeof FindSourceTablesOutput>;

export type JobId = 'find-source-tables';

export interface JobDefinition<I = unknown, O = unknown> {
  readonly id: JobId;
  readonly input: z.ZodType<I>;
  readonly output: z.ZodType<O>;
  /** Mechanical checks on a schema-valid output. Return one message per failure. */
  readonly checks: (input: I, output: O) => string[];
}

/** Every target sheet must be used by at least one proposed table; every `usedBy` must name a real sheet. */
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

export const JOBS: Readonly<Record<JobId, JobDefinition<never, unknown>>> = {
  'find-source-tables': findSourceTables as unknown as JobDefinition<never, unknown>,
};

export function isJobId(id: string): id is JobId {
  return Object.hasOwn(JOBS, id);
}
