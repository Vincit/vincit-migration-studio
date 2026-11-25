import { z } from 'zod';
import type { Project } from '@mms/mapping-core';
import type { Proposal, ProposalItem } from './proposal.js';
import type { TablePlan } from './table-plan.js';

/**
 * Fill the Field List: Claude gets the template's Field List rows (names, descriptions, types, lengths, never data)
 * and answers every row with the most likely source table and field. The answer becomes a proposal; the table list
 * is whatever tables that proposal uses.
 */
export interface FillRow {
  id: string;
  sheet: string;
  group?: string;
  description: string;
  importance?: string;
  type?: string;
  length?: number;
  decimals?: number;
  field: string;
}

export interface FillRequest {
  entity: string;
  system: string;
  scope?: string;
  target: string;
  fieldList: FillRow[];
}

const targetName = (f: { displayName: string; technicalName?: string | undefined }): string =>
  f.technicalName ?? f.displayName;

/** One row per target field, in Field List order. Ids tie each answer back to its row. */
export function buildFillRequest(
  project: Project,
  args: { entity: string; system: string; scope?: string | undefined },
): FillRequest | undefined {
  const target = project.targetDefinition;
  if (!target) return undefined;
  const rows: FillRow[] = [];
  let n = 0;
  for (const st of target.structures) {
    for (const f of st.fields) {
      n++;
      rows.push({
        id: `r${n}`,
        sheet: st.displayName,
        ...(f.group ? { group: f.group } : {}),
        description: f.description ?? f.displayName,
        ...(f.importance ? { importance: f.importance } : f.required ? { importance: 'mandatory' } : {}),
        type: f.nativeType ?? f.datatype,
        ...(f.length !== undefined ? { length: f.length } : {}),
        ...(f.decimals !== undefined ? { decimals: f.decimals } : {}),
        field: targetName(f),
      });
    }
  }
  if (rows.length === 0) return undefined;
  return {
    entity: args.entity,
    system: args.system,
    ...(args.scope && args.scope.trim() !== '' ? { scope: args.scope.trim() } : {}),
    target: target.name,
    fieldList: rows,
  };
}

/** Splits a request into calls of at most `size` rows. Each call is complete on its own. */
export function chunkFillRequest(req: FillRequest, size = 48): FillRequest[] {
  const out: FillRequest[] = [];
  for (let i = 0; i < req.fieldList.length; i += size) out.push({ ...req, fieldList: req.fieldList.slice(i, i + size) });
  return out;
}

const AnswerSchema = z.strictObject({
  rows: z.array(
    z.strictObject({
      id: z.string(),
      kind: z.enum(['direct', 'combine', 'constant', 'derived', 'lookup', 'none']),
      sources: z.array(z.strictObject({ table: z.string(), field: z.string() })),
      confidence: z.enum(['high', 'medium', 'low']),
      comments: z.string(),
    }),
  ),
  tables: z.array(z.strictObject({ table: z.string(), description: z.string() })),
  citations: z.array(z.strictObject({ title: z.string(), url: z.string() })).optional(),
});
export type FillAnswer = z.infer<typeof AnswerSchema>;

export type FillReadResult =
  | { ok: true; items: ProposalItem[]; tables: { table: string; description: string }[] }
  | { ok: false; error: string };

/** One answer (one chunk) to proposal items. Rows that do not belong to the request are refused, not guessed. */
export function itemsFromFill(output: unknown, req: FillRequest): FillReadResult {
  const r = AnswerSchema.safeParse(output);
  if (!r.success) return { ok: false, error: z.prettifyError(r.error) };
  const byId = new Map(req.fieldList.map((x) => [x.id, x]));
  const items: ProposalItem[] = [];
  for (const row of r.data.rows) {
    const src = byId.get(row.id);
    if (!src) return { ok: false, error: `The answer names a row "${row.id}" that was not asked.` };
    items.push({
      sheet: src.sheet,
      field: src.field,
      kind: row.kind,
      sources: row.sources,
      confidence: row.confidence,
      rationale: row.comments,
      ...(r.data.citations && r.data.citations.length > 0 ? { citations: r.data.citations } : {}),
    });
  }
  return { ok: true, items, tables: r.data.tables };
}

/** Adds answered items to a proposal, replacing earlier answers for the same sheet and field. */
export function mergeProposal(existing: Proposal | undefined, items: readonly ProposalItem[], at: string): Proposal {
  const edited = (e: ProposalItem): boolean => e.edited === true;
  const keep = (existing?.items ?? []).filter(
    (e) => edited(e) || !items.some((i) => i.sheet === e.sheet && i.field === e.field),
  );
  const fresh = items.filter((i) => !(existing?.items ?? []).some((e) => edited(e) && e.sheet === i.sheet && e.field === i.field));
  return {
    origin: 'claude',
    createdAt: existing?.createdAt ?? at,
    items: [...keep, ...fresh],
    ...(existing?.finalizedAt ? { finalizedAt: existing.finalizedAt } : {}),
  };
}

/**
 * The table list that falls out of a filled Field List: every table the answers use, with the fields to extract
 * and the sheets it feeds. The descriptions come from the answers.
 */
export function tablePlanFromProposal(
  proposal: Proposal,
  descriptions: ReadonlyMap<string, string>,
  at: string,
): TablePlan {
  const by = new Map<string, { table: string; fields: Set<string>; sheets: Set<string> }>();
  for (const item of proposal.items) {
    for (const s of item.sources) {
      const key = s.table.toUpperCase();
      const e = by.get(key) ?? { table: s.table, fields: new Set<string>(), sheets: new Set<string>() };
      e.fields.add(s.field);
      e.sheets.add(item.sheet);
      by.set(key, e);
    }
  }
  const tables = [...by.values()]
    .sort((a, b) => b.fields.size - a.fields.size)
    .map((e) => ({
      table: e.table,
      description: descriptions.get(e.table.toUpperCase()) ?? '',
      keyFields: [] as string[],
      fieldsToExtract: [...e.fields],
      joinTo: [] as string[],
      usedBy: [...e.sheets],
      sources: [] as { title: string; url: string }[],
    }));
  return { origin: 'claude', status: 'proposed', tables, createdAt: at };
}
