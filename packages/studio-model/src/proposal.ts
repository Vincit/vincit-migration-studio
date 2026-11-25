import { z } from 'zod';
import type { FieldMapping, Project, SourceDataset, SourceField, TargetField } from '@mms/mapping-core';
import type { FieldDictionary } from '@mms/file-import';
import { draftToMapping, emptyDraft } from './drafts.js';
import { upsertMapping } from './edit.js';
import type { TablePlan } from './table-plan.js';

/**
 * A proposed mapping: where each target field might come from. Names only, never data. Saved with the project
 * (optional). The proposal is advice: it becomes a mapping only when the user applies it, and even then it stays
 * "needs review" until approved.
 */
export const ProposalItemSchema = z.strictObject({
  sheet: z.string().min(1),
  field: z.string().min(1),
  kind: z.enum(['direct', 'combine', 'constant', 'derived', 'lookup', 'none']),
  /** What the model said about its own answer. Used only while nothing can be checked against real structures. */
  confidence: z.enum(['high', 'medium', 'low']).optional(),
  sources: z.array(z.strictObject({ table: z.string().min(1), field: z.string().min(1) })),
  rationale: z.string(),
  note: z.string().optional(),
  citations: z.array(z.strictObject({ title: z.string(), url: z.string() })).optional(),
  /** True once the user changed this row; Claude and uploads never overwrite it. */
  edited: z.boolean().optional(),
  /** Claude chose this source as the closest match for a suggestion that named a field the structure lacks. */
  viaGap: z.boolean().optional(),
});
export type ProposalItem = z.infer<typeof ProposalItemSchema>;

export const ProposalSchema = z.strictObject({
  origin: z.enum(['claude', 'upload']),
  createdAt: z.string(),
  items: z.array(ProposalItemSchema),
  /** Set when the user finalizes the suggestions; the list is then locked until reopened. */
  finalizedAt: z.string().optional(),
});
export type Proposal = z.infer<typeof ProposalSchema>;

export type ProposalReadResult = { ok: true; proposal: Proposal } | { ok: false; error: string };

export function proposalFromClaude(output: unknown, at: string): ProposalReadResult {
  const r = z.strictObject({ items: z.array(ProposalItemSchema) }).safeParse(output);
  return r.success
    ? { ok: true, proposal: { origin: 'claude', createdAt: at, items: r.data.items } }
    : { ok: false, error: z.prettifyError(r.error) };
}

export function parseProposalJson(text: string): ProposalReadResult {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    return { ok: false, error: 'The file is not valid JSON.' };
  }
  const r = ProposalSchema.safeParse(doc);
  return r.success
    ? { ok: true, proposal: { ...r.data, origin: 'upload' } }
    : { ok: false, error: z.prettifyError(r.error) };
}

// ------------------------------------------------------------------ the request (structure only)

export interface ProposeRequest {
  entity: string;
  system: string;
  target: {
    name: string;
    sheets: {
      name: string;
      fields: { name: string; description?: string; type?: string; length?: number; required?: boolean }[];
    }[];
  };
  sourceTables: {
    table: string;
    description?: string;
    usedBy?: string[];
    fields: { name: string; description?: string; type?: string; length?: number; isKey?: boolean }[];
  }[];
}

const targetName = (f: Pick<TargetField, 'displayName' | 'technicalName'>): string => f.technicalName ?? f.displayName;
const sourceName = (f: Pick<SourceField, 'displayName' | 'technicalName'>): string => f.technicalName ?? f.displayName;

/** What Claude may see: target and source structure (names, types, lengths, descriptions). Never rows. */
export function buildProposeRequest(
  project: Project,
  args: { entity: string; system: string; plan?: TablePlan | undefined },
): ProposeRequest | undefined {
  const target = project.targetDefinition;
  if (!target) return undefined;
  const datasets = project.sourceDefinitions.flatMap((s) => s.datasets);
  if (datasets.length === 0) return undefined;
  return {
    entity: args.entity,
    system: args.system,
    target: {
      name: target.name,
      sheets: target.structures
        .filter((s) => s.fields.length > 0)
        .map((s) => ({
          name: s.displayName,
          fields: s.fields.map((f) => ({
            name: targetName(f),
            ...(f.description ? { description: f.description } : {}),
            type: f.datatype,
            ...(f.length !== undefined ? { length: f.length } : {}),
            required: f.required,
          })),
        })),
    },
    sourceTables: datasets
      .filter((d) => d.fields.length > 0)
      .map((d) => {
        const usedBy = args.plan?.tables.find((t) => t.table.toUpperCase() === d.name.toUpperCase())?.usedBy;
        return {
          table: d.name,
          ...(d.description ? { description: d.description } : {}),
          ...(usedBy && usedBy.length > 0 ? { usedBy } : {}),
          fields: d.fields.map((f) => ({
            name: sourceName(f),
            ...(f.description ? { description: f.description } : {}),
            type: f.datatype,
            ...(f.length !== undefined ? { length: f.length } : {}),
            ...(f.isKey ? { isKey: true } : {}),
          })),
        };
      }),
  };
}

// ------------------------------------------------------------------ confidence

export type Band = 'green' | 'yellow' | 'red' | 'na';

export interface ScoredItem {
  item: ProposalItem;
  band: Band;
  /** 0 to 1. */
  score: number;
  /** Why, in plain words: each thing that raised or lowered the score. */
  reasons: string[];
  /** The target and source it resolved to; present when it can be applied as a direct mapping. */
  apply?: { structureId: string; fieldId: string; datasetId: string; sourceFieldId: string };
  /** The target already has a mapping, which applying would not overwrite. */
  alreadyMapped: boolean;
}

const up = (s: string): string => s.toUpperCase();
const words = (s: string): Set<string> =>
  new Set(
    s
      .toLowerCase()
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length > 1),
  );
function overlap(a: string, b: string): number {
  const x = words(a);
  const y = words(b);
  if (x.size === 0 || y.size === 0) return 0;
  let n = 0;
  for (const w of x) if (y.has(w)) n++;
  return n / Math.min(x.size, y.size);
}
const family = (t: string): string =>
  t === 'integer' || t === 'decimal' ? 'number' : t === 'date' || t === 'dateTime' ? 'date' : t;

/**
 * Confidence from evidence, never from the model's own say-so:
 * the source exists in the real structure (0.35), types fit (0.20), length fits (0.10),
 * names or descriptions overlap (0.20), the table is meant for this sheet (0.10), a source is cited (0.05),
 * and the same decision was approved before (memory, up to 0.15 extra, capped at 1).
 * Only a single-source direct proposal can be green. Combine, constant and lookup are advice for the user:
 * yellow at best. No source is "na".
 */
export function scoreProposal(
  project: Project,
  proposal: Proposal,
  extras: {
    plan?: TablePlan | undefined;
    dictionary?: FieldDictionary | undefined;
    /** Approved before? Returns how often and from which layer. */
    memory?: ((item: ProposalItem) => { count: number; layer: string } | undefined) | undefined;
    /**
     * The suggestions are final and structures are being provided: a row whose table has no structure yet is
     * waiting (band na), not scored from Claude's own confidence.
     */
    waitingForStructure?: boolean | undefined;
  } = {},
): ScoredItem[] {
  const target = project.targetDefinition;
  const datasets = project.sourceDefinitions.flatMap((s) => s.datasets);
  const mapped = new Set(
    project.mappingDefinition.mappings.map((m) => `${m.targetStructureId}/${m.targetFieldId}`),
  );
  const dictFields = new Set((extras.dictionary?.entries ?? []).map((e) => `${up(e.table)}.${up(e.field)}`));
  const dictTables = new Set((extras.dictionary?.entries ?? []).map((e) => up(e.table)));
  return proposal.items.map((item): ScoredItem => {
    const structure = target?.structures.find((s) => s.displayName === item.sheet);
    const field = structure?.fields.find((f) => targetName(f) === item.field);
    if (!structure || !field) {
      return { item, band: 'red', score: 0, reasons: ['The target field is not in the loaded target.'], alreadyMapped: false };
    }
    const alreadyMapped = mapped.has(`${structure.id}/${field.id}`);
    if (item.kind === 'none' || item.kind === 'constant' || item.kind === 'derived' || item.sources.length === 0) {
      return { item, band: 'na', score: 0, reasons: [item.rationale || 'No source proposed.'], alreadyMapped };
    }

    const reasons: string[] = [];
    let score = 0;
    let exists = 0;
    let ds: SourceDataset | undefined;
    let sf: SourceField | undefined;
    const missing: string[] = [];
    let unknown = 0;
    const unknownTables = new Set<string>();
    for (const s of item.sources) {
      const d = datasets.find((x) => up(x.name) === up(s.table));
      const f = d?.fields.find((x) => up(sourceName(x)) === up(s.field) || up(x.displayName) === up(s.field));
      if (f) {
        exists++;
        ds ??= d;
        sf ??= f;
      } else if (dictFields.has(`${up(s.table)}.${up(s.field)}`)) {
        exists++;
        reasons.push(`${s.table}.${s.field} is in the dictionary.`);
      } else if (d || dictTables.has(up(s.table))) {
        missing.push(`${s.table}.${s.field}`);
      } else {
        unknown++;
        unknownTables.add(s.table);
      }
    }
    if (missing.length > 0) {
      return {
        item,
        band: 'red',
        score: 0.2,
        reasons: missing.map((m) => `${m} is not in that table's structure. Check the name.`),
        alreadyMapped,
      };
    }
    if (unknown > 0 && extras.waitingForStructure) {
      return {
        item,
        band: 'na',
        score: 0,
        reasons: [`Waiting for the structure of ${[...unknownTables].join(', ')}. Nothing to check against yet.`],
        alreadyMapped,
      };
    }
    if (unknown > 0) {
      // Nothing to check against yet: the model's own confidence, shown as unverified, with memory and citations.
      let u = ({ high: 0.8, medium: 0.6, low: 0.35 } as const)[item.confidence ?? 'medium'];
      reasons.push(`Not checked against your tables yet. Claude is ${item.confidence ?? 'unsure'}.`);
      const approved = extras.memory?.(item);
      if (approved) {
        u += 0.15;
        reasons.push(`Approved before ${approved.count} time${approved.count === 1 ? '' : 's'} (${approved.layer} memory).`);
      }
      if ((item.citations?.length ?? 0) > 0) u += 0.05;
      const one = item.kind === 'direct' && item.sources.length === 1;
      const ub: Band = u >= 0.8 && one ? 'green' : u >= 0.5 ? 'yellow' : 'red';
      if (!one) reasons.push(`A ${item.kind} mapping is advice: you build it in Map.`);
      return { item, band: ub, score: Math.min(1, Math.round(u * 100) / 100), reasons, alreadyMapped };
    }
    const existsShare = exists / item.sources.length;
    score += 0.35 * existsShare;
    if (existsShare === 1) reasons.push('Source field exists in the structure.');

    if (sf) {
      if (family(sf.datatype) === family(field.datatype) || sf.datatype === 'unknown' || field.datatype === 'unknown') {
        score += 0.2;
        reasons.push('Types fit.');
      } else reasons.push(`Types differ (${sf.datatype} to ${field.datatype}).`);
      if (sf.length !== undefined && field.length !== undefined) {
        if (sf.length <= field.length) {
          score += 0.1;
          reasons.push('Length fits.');
        } else reasons.push(`Source is longer (${sf.length}) than the target (${field.length}).`);
      } else score += 0.05;
      const sim = Math.max(
        overlap(sourceName(sf), targetName(field)),
        overlap(`${sf.displayName} ${sf.description ?? ''}`, `${field.displayName} ${field.description ?? ''}`),
      );
      score += 0.2 * Math.min(1, sim);
      if (sim >= 0.5) reasons.push('Names or descriptions match.');
    }

    const planned = extras.plan?.tables.find((t) => up(t.table) === up(item.sources[0]!.table));
    if (planned?.usedBy.some((u) => u === item.sheet)) {
      score += 0.1;
      reasons.push('The table list names this table for this sheet.');
    }
    const seen = extras.memory?.(item);
    if (seen) {
      score += 0.15;
      reasons.push(`Approved before ${seen.count} time${seen.count === 1 ? '' : 's'} (${seen.layer} memory).`);
    }
    if ((item.citations?.length ?? 0) > 0) {
      score += 0.05;
      reasons.push('A source is cited.');
    }

    const single = item.kind === 'direct' && item.sources.length === 1;
    let band: Band = score >= 0.8 && single && existsShare === 1 ? 'green' : score >= 0.5 ? 'yellow' : 'red';
    if (!single && band === 'green') band = 'yellow';
    if (!single) reasons.push(`A ${item.kind} mapping is advice: you build it in Map.`);
    if (item.viaGap) {
      // A guess for a near-miss never looks like a rule-based match.
      if (band === 'green') band = 'yellow';
      reasons.push(item.rationale ? `Claude chose this as the closest match: ${item.rationale}` : 'Claude chose this as the closest match.');
    }
    return {
      item,
      band,
      score: Math.min(1, Math.round(score * 100) / 100),
      reasons,
      ...(single && ds && sf
        ? { apply: { structureId: structure.id, fieldId: field.id, datasetId: ds.id, sourceFieldId: sf.id } }
        : {}),
      alreadyMapped,
    };
  });
}

export interface ProposalCounts {
  green: number;
  yellow: number;
  red: number;
  na: number;
  total: number;
  /** Target fields the proposal does not mention at all. */
  unanswered: number;
}

export function proposalCounts(project: Project, scored: readonly ScoredItem[]): ProposalCounts {
  const c = { green: 0, yellow: 0, red: 0, na: 0 };
  for (const s of scored) c[s.band]++;
  const total = (project.targetDefinition?.structures ?? []).reduce((n, s) => n + s.fields.length, 0);
  return { ...c, total, unanswered: Math.max(0, total - scored.length) };
}

/** Applies the direct proposals in the given bands as "needs review" mappings. Existing mappings are never overwritten. */
export function applyProposal(
  project: Project,
  scored: readonly ScoredItem[],
  bands: readonly Band[],
  at: string,
): { project: Project; applied: number; skipped: number } {
  let p = project;
  let applied = 0;
  let skipped = 0;
  for (const s of scored) {
    if (!bands.includes(s.band) || !s.apply) continue;
    if (s.alreadyMapped) {
      skipped++;
      continue;
    }
    const draft = { ...emptyDraft('direct'), source: { datasetId: s.apply.datasetId, fieldId: s.apply.sourceFieldId } };
    const r = draftToMapping(p, s.apply.structureId, s.apply.fieldId, draft, { needsReview: true });
    if (!r.ok) {
      skipped++;
      continue;
    }
    p = upsertMapping(p, r.mapping as FieldMapping, at);
    applied++;
  }
  return { project: p, applied, skipped };
}

/** Marks the proposal's "needs review" mappings in the given bands as approved ("mapped"). */
export function approveProposal(
  project: Project,
  scored: readonly ScoredItem[],
  bands: readonly Band[],
  at: string,
): { project: Project; approved: number } {
  const ids = new Set(
    scored.filter((s) => bands.includes(s.band) && s.apply).map((s) => `${s.apply!.structureId}/${s.apply!.fieldId}`),
  );
  let approved = 0;
  const mappings = project.mappingDefinition.mappings.map((m) => {
    if (m.status !== 'needsReview' || !ids.has(`${m.targetStructureId}/${m.targetFieldId}`)) return m;
    approved++;
    return { ...m, status: 'mapped' as const };
  });
  return {
    project: approved === 0 ? project : { ...project, updatedAt: at as Project['updatedAt'], mappingDefinition: { ...project.mappingDefinition, mappings } },
    approved,
  };
}
