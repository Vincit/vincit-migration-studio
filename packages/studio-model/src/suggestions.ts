import type { Project } from '@mms/mapping-core';
import type { Proposal, ProposalItem } from './proposal.js';
import { tablePlanFromProposal } from './fill.js';
import type { TablePlan } from './table-plan.js';

type Source = { table: string; field: string };

const same = (a: readonly Source[], b: readonly Source[]): boolean =>
  a.length === b.length &&
  a.every((s, i) => s.table.trim().toUpperCase() === b[i]!.table.trim().toUpperCase() && s.field.trim().toUpperCase() === b[i]!.field.trim().toUpperCase());

/**
 * The kind after the sources change. A lookup, constant or derived row keeps its kind; only a source count that
 * cannot fit the kind changes it (none for zero sources, combine for several, direct for one).
 */
function kindAfter(kind: ProposalItem['kind'], count: number): ProposalItem['kind'] {
  if (count === 0) return 'none';
  if (kind === 'none') return count === 1 ? 'direct' : 'combine';
  if (kind === 'direct' && count > 1) return 'combine';
  if (kind === 'combine' && count === 1) return 'direct';
  return kind;
}

/** "Sheet.Field" for every field the target has: the rows a suggestion may exist for. */
export function targetFieldKeys(project: Project): Set<string> {
  return new Set(
    (project.targetDefinition?.structures ?? []).flatMap((st) =>
      st.fields.map((f) => `${st.displayName}.${f.technicalName ?? f.displayName}`),
    ),
  );
}

/** A row after the user changed its sources: marked edited, and no longer "chosen by Claude". */
function byUser(i: ProposalItem, sources: Source[]): ProposalItem {
  const row: ProposalItem = { ...i, sources, kind: kindAfter(i.kind, sources.length), edited: true };
  delete row.viaGap;
  return row;
}

/** The user changes where a target field comes from. The row is marked edited. A finalized list is not changed. */
export function editSuggestion(p: Proposal, sheet: string, field: string, sources: Source[]): Proposal {
  if (p.finalizedAt) return p;
  if (!p.items.some((i) => i.sheet === sheet && i.field === field)) return p;
  return {
    ...p,
    items: p.items.map((i) => (i.sheet === sheet && i.field === field ? byUser(i, sources) : i)),
  };
}

/**
 * Brings an uploaded, corrected copy of the suggestions in. Only rows that really differ are changed (and tagged
 * edited); case and spaces do not count. With `known` (the target's fields), rows the target does not have are
 * ignored and reported, and valid rows that are not answered yet are added. The upload never carries a finalized
 * mark or edited tags in.
 */
export function applyCorrections(
  existing: Proposal | undefined,
  uploaded: Proposal,
  known?: ReadonlySet<string>,
): { proposal: Proposal; changed: number; ignored: string[] } {
  let changed = 0;
  const ignored: string[] = [];
  const items = [...(existing?.items ?? [])];
  for (const u of uploaded.items) {
    const key = `${u.sheet}.${u.field}`;
    const at = items.findIndex((i) => i.sheet === u.sheet && i.field === u.field);
    if (at < 0) {
      if (known && !known.has(key)) {
        ignored.push(key);
        continue;
      }
      if (!known && existing) {
        ignored.push(key);
        continue;
      }
      const row: ProposalItem = { ...u };
      delete row.edited;
      items.push(existing ? { ...row, edited: true } : row);
      changed += 1;
      continue;
    }
    const current = items[at]!;
    if (same(current.sources, u.sources)) continue;
    items[at] = byUser(current, u.sources);
    changed += 1;
  }
  const base = existing ?? { origin: uploaded.origin, createdAt: uploaded.createdAt };
  return { proposal: { ...base, items }, changed, ignored };
}

/** A row worth a second look: Claude was not sure and the user has not touched it. */
export const isUnsure = (i: ProposalItem): boolean => i.edited !== true && i.confidence !== 'high';

/**
 * The table list that follows the suggestions. Descriptions and what an earlier list knew about a table (keys,
 * joins, selection, category, sources) are kept for tables that are still used. `extra` adds descriptions that just
 * arrived from Claude.
 */
export function rebuildTablePlan(
  p: Proposal,
  plan: TablePlan | undefined,
  at: string,
  extra?: ReadonlyMap<string, string>,
): TablePlan {
  const descriptions = new Map<string, string>();
  for (const t of plan?.tables ?? []) descriptions.set(t.table.toUpperCase(), t.description);
  for (const [k, v] of extra ?? []) descriptions.set(k.toUpperCase(), v);
  const built = tablePlanFromProposal(p, descriptions, at);
  const before = new Map((plan?.tables ?? []).map((t) => [t.table.toUpperCase(), t]));
  const tables = built.tables.map((t) => {
    const old = before.get(t.table.toUpperCase());
    return old
      ? {
          ...t,
          keyFields: old.keyFields,
          joinTo: old.joinTo,
          sources: old.sources,
          ...(old.category !== undefined ? { category: old.category } : {}),
          ...(old.purpose !== undefined ? { purpose: old.purpose } : {}),
          ...(old.selection !== undefined ? { selection: old.selection } : {}),
        }
      : t;
  });
  return { ...built, tables, status: p.finalizedAt ? 'accepted' : 'proposed' };
}
