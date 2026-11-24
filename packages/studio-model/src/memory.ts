import { z } from 'zod';
import { targetDateFormat, type Project, type SourceField } from '@mms/mapping-core';
import type { Proposal, ProposalItem } from './proposal.js';

/**
 * Learning memory: what the user approved, kept as plain JSON files and read into a graph in memory.
 * Two layers. The customer layer holds that customer's decisions. The general layer holds only what is true for the
 * SAP standard: table and field names and rule layouts, with no customer name, no notes, no constants and no lookup
 * values, and nothing from the customer's own namespace (Z and Y fields). Another customer sees the general layer
 * plus its own.
 */
export const MEMORY_FORMAT = 'mms.memory';
export const MEMORY_VERSION = 1;

const SourceRef = z.strictObject({ table: z.string().min(1), field: z.string().min(1) });

export const DecisionSchema = z.strictObject({
  entity: z.string().min(1),
  sheet: z.string().min(1),
  field: z.string().min(1),
  kind: z.enum(['direct', 'combine', 'lookup']),
  sources: z.array(SourceRef).min(1),
  /** Times this exact decision was approved. */
  count: z.number().int().positive(),
  lastApproved: z.string(),
  /** Layout the target field expects for dates (for example yyyy-MM-dd). A layout, never a value. */
  dateFormat: z.string().optional(),
  /** Routines applied after the source, with only layout-like settings. */
  rules: z
    .array(z.strictObject({ routine: z.string(), settings: z.record(z.string(), z.string()) }))
    .optional(),
  /** Customer layer only. */
  note: z.string().optional(),
});
export type Decision = z.infer<typeof DecisionSchema>;

export const MemoryStoreSchema = z.strictObject({
  format: z.literal(MEMORY_FORMAT),
  schemaVersion: z.literal(MEMORY_VERSION),
  layer: z.enum(['customer', 'general']),
  decisions: z.array(DecisionSchema),
});
export type MemoryStore = z.infer<typeof MemoryStoreSchema>;

export const emptyMemory = (layer: MemoryStore['layer']): MemoryStore => ({
  format: MEMORY_FORMAT,
  schemaVersion: MEMORY_VERSION,
  layer,
  decisions: [],
});

export function encodeMemory(store: MemoryStore): string {
  return JSON.stringify(MemoryStoreSchema.parse(store), null, 2) + '\n';
}

export type MemoryReadResult = { ok: true; store: MemoryStore } | { ok: false; error: string };

export function decodeMemory(text: string): MemoryReadResult {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    return { ok: false, error: 'The memory file is not valid JSON.' };
  }
  const r = MemoryStoreSchema.safeParse(doc);
  return r.success ? { ok: true, store: r.data } : { ok: false, error: z.prettifyError(r.error) };
}

// ------------------------------------------------------------------ learning

const up = (s: string): string => s.toUpperCase();
const keyOf = (d: Pick<Decision, 'entity' | 'sheet' | 'field' | 'kind' | 'sources'>): string =>
  [up(d.entity), d.sheet, up(d.field), d.kind, d.sources.map((s) => `${up(s.table)}.${up(s.field)}`).join('+')].join('|');

/** SAP's customer namespace: fields and tables that start with Z or Y belong to the customer. */
const customerNamespace = (name: string): boolean => /^[ZY]/i.test(name);

/** Routine settings that are layouts, not data. Anything else is left out of the general layer. */
const LAYOUT_SETTINGS = new Set(['format', 'inputformat', 'outputformat', 'pattern', 'locale', 'timezone']);

const sourceName = (f: SourceField): string => f.technicalName ?? f.displayName;

export interface LearnResult {
  customer: MemoryStore;
  general: MemoryStore;
  /** Approved mappings that were recorded. */
  learned: number;
  /** Approved mappings that were not recorded (constants, JavaScript, no source). */
  skipped: number;
}

function bump(store: MemoryStore, d: Decision): MemoryStore {
  const k = keyOf(d);
  const i = store.decisions.findIndex((x) => keyOf(x) === k);
  if (i < 0) return { ...store, decisions: [...store.decisions, d] };
  const old = store.decisions[i]!;
  const merged: Decision = {
    ...old,
    count: old.count + 1,
    lastApproved: d.lastApproved,
    ...(d.dateFormat ? { dateFormat: d.dateFormat } : {}),
    ...(d.rules ? { rules: d.rules } : {}),
    ...(d.note ? { note: d.note } : {}),
  };
  return { ...store, decisions: store.decisions.map((x, n) => (n === i ? merged : x)) };
}

/**
 * Records every approved mapping ("mapped", with a source). Constants and JavaScript are skipped because they hold
 * values or code. Lookups are recorded as "this field uses a lookup from that source", never the entries.
 * The general layer gets the same decision stripped of notes and customer-namespace names.
 */
export function learnFromProject(
  stores: { customer: MemoryStore; general: MemoryStore },
  project: Project,
  entity: string,
  at: string,
): LearnResult {
  const target = project.targetDefinition;
  let customer = stores.customer;
  let general = stores.general;
  let learned = 0;
  let skipped = 0;
  if (!target) return { customer, general, learned, skipped };
  const datasets = new Map(project.sourceDefinitions.flatMap((s) => s.datasets).map((d) => [d.id, d]));
  for (const m of project.mappingDefinition.mappings) {
    if (m.status !== 'mapped') continue;
    const st = target.structures.find((s) => s.id === m.targetStructureId);
    const f = st?.fields.find((x) => x.id === m.targetFieldId);
    if (!st || !f) continue;
    const kindOk = m.mappingType === 'direct' || m.mappingType === 'lookup';
    const sources = m.sourceReferences.flatMap((r) => {
      const d = datasets.get(r.datasetId);
      const sf = d?.fields.find((x) => x.id === r.fieldId);
      return d && sf ? [{ table: d.name, field: sourceName(sf) }] : [];
    });
    if (!kindOk || sources.length === 0) {
      skipped++;
      continue;
    }
    const kind: Decision['kind'] =
      m.mappingType === 'lookup' ? 'lookup' : sources.length > 1 ? 'combine' : 'direct';
    const fieldName = f.technicalName ?? f.displayName;
    const df = targetDateFormat(st, f);
    const rules = m.transformations.flatMap((t) =>
      t.kind === 'routine'
        ? [
            {
              routine: String(t.routineId),
              settings: Object.fromEntries(
                Object.entries(t.configuration)
                  .filter(([k, v]) => typeof v === 'string' && LAYOUT_SETTINGS.has(k.toLowerCase()))
                  .map(([k, v]) => [k, String(v)]),
              ),
            },
          ]
        : [],
    );
    const base: Decision = {
      entity,
      sheet: st.displayName,
      field: fieldName,
      kind,
      sources,
      count: 1,
      lastApproved: at,
      ...(df ? { dateFormat: df } : {}),
      ...(rules.length > 0 ? { rules } : {}),
    };
    customer = bump(customer, base);
    const shareable =
      !customerNamespace(fieldName) && !sources.some((s) => customerNamespace(s.field) || customerNamespace(s.table));
    if (shareable) general = bump(general, base);
    learned++;
  }
  return { customer, general, learned, skipped };
}

// ------------------------------------------------------------------ the graph and suggestions

export interface MemoryNode {
  id: string;
  type: 'target' | 'source';
  label: string;
}
export interface MemoryEdge {
  from: string;
  to: string;
  kind: Decision['kind'];
  count: number;
  layer: MemoryStore['layer'];
}

/** The decisions as a graph: target field nodes, source field nodes, edges weighted by approvals. Built on load. */
export function buildGraph(stores: readonly MemoryStore[]): { nodes: MemoryNode[]; edges: MemoryEdge[] } {
  const nodes = new Map<string, MemoryNode>();
  const edges: MemoryEdge[] = [];
  for (const s of stores) {
    for (const d of s.decisions) {
      const t = `target:${d.sheet}.${up(d.field)}`;
      nodes.set(t, { id: t, type: 'target', label: `${d.sheet}.${d.field}` });
      for (const src of d.sources) {
        const id = `source:${up(src.table)}.${up(src.field)}`;
        nodes.set(id, { id, type: 'source', label: `${src.table}.${src.field}` });
        edges.push({ from: t, to: id, kind: d.kind, count: d.count, layer: s.layer });
      }
    }
  }
  return { nodes: [...nodes.values()], edges };
}

export interface MemorySuggestion {
  decision: Decision;
  layer: MemoryStore['layer'];
  /** `exact` = same sheet and field; `field` = the same field name elsewhere. */
  match: 'exact' | 'field';
}

/**
 * What was approved before for this target field. The customer layer comes first, then the general layer; an exact
 * sheet-and-field match before the same field name elsewhere; then the most approvals.
 */
export function suggestFromMemory(
  stores: { customer: MemoryStore; general: MemoryStore },
  q: { entity: string; sheet: string; field: string },
): MemorySuggestion[] {
  const out: MemorySuggestion[] = [];
  for (const store of [stores.customer, stores.general]) {
    for (const d of store.decisions) {
      if (up(d.field) !== up(q.field)) continue;
      const exact = up(d.entity) === up(q.entity) && d.sheet === q.sheet;
      out.push({ decision: d, layer: store.layer, match: exact ? 'exact' : 'field' });
    }
  }
  const rank = (s: MemorySuggestion): number =>
    (s.layer === 'customer' ? 0 : 1000000) + (s.match === 'exact' ? 0 : 100000) - s.decision.count;
  return out.sort((a, b) => rank(a) - rank(b));
}

/** True when the same target field and the same sources were approved before; used as evidence in confidence. */
export function memoryEvidence(
  stores: { customer: MemoryStore; general: MemoryStore },
  entity: string,
  item: Pick<ProposalItem, 'sheet' | 'field' | 'sources'>,
): { count: number; layer: MemoryStore['layer'] } | undefined {
  const want = item.sources.map((s) => `${up(s.table)}.${up(s.field)}`).join('+');
  for (const s of suggestFromMemory(stores, { entity, sheet: item.sheet, field: item.field })) {
    const have = s.decision.sources.map((x) => `${up(x.table)}.${up(x.field)}`).join('+');
    if (have === want) return { count: s.decision.count, layer: s.layer };
  }
  return undefined;
}

/**
 * A proposal made from memory alone, no Claude: for each target field with a remembered decision whose sources exist
 * in the loaded tables. Fields without a usable memory are left out (they are "not answered").
 */
export function proposalFromMemory(
  stores: { customer: MemoryStore; general: MemoryStore },
  project: Project,
  entity: string,
  at: string,
): Proposal {
  const target = project.targetDefinition;
  const datasets = project.sourceDefinitions.flatMap((s) => s.datasets);
  const has = (table: string, field: string): boolean =>
    datasets.some(
      (d) =>
        up(d.name) === up(table) &&
        d.fields.some((f) => up(sourceName(f)) === up(field) || up(f.displayName) === up(field)),
    );
  const items: ProposalItem[] = [];
  for (const st of target?.structures ?? []) {
    for (const f of st.fields) {
      const name = f.technicalName ?? f.displayName;
      const hit = suggestFromMemory(stores, { entity, sheet: st.displayName, field: name }).find((s) =>
        s.decision.sources.every((x) => has(x.table, x.field)),
      );
      if (!hit) continue;
      items.push({
        sheet: st.displayName,
        field: name,
        kind: hit.decision.kind,
        sources: hit.decision.sources,
        rationale: `Approved ${hit.decision.count} time${hit.decision.count === 1 ? '' : 's'} before (${hit.layer} memory${hit.match === 'field' ? ', same field elsewhere' : ''}).`,
        ...(hit.layer === 'customer' && hit.decision.note ? { note: hit.decision.note } : {}),
      });
    }
  }
  return { origin: 'upload', createdAt: at, items };
}
