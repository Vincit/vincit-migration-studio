import type { Proposal, ProposalItem } from './proposal.js';
import { tablePlanFromProposal } from './fill.js';
import type { TablePlan } from './table-plan.js';

type Source = { table: string; field: string };

const same = (a: readonly Source[], b: readonly Source[]): boolean =>
  a.length === b.length &&
  a.every((s, i) => s.table.trim().toUpperCase() === b[i]!.table.trim().toUpperCase() && s.field.trim().toUpperCase() === b[i]!.field.trim().toUpperCase());

const kindFor = (n: number): ProposalItem['kind'] => (n === 0 ? 'none' : n === 1 ? 'direct' : 'combine');

/** The user changes where a target field comes from. The row is marked edited. A finalized list is not changed. */
export function editSuggestion(p: Proposal, sheet: string, field: string, sources: Source[]): Proposal {
  if (p.finalizedAt) return p;
  if (!p.items.some((i) => i.sheet === sheet && i.field === field)) return p;
  return {
    ...p,
    items: p.items.map((i) =>
      i.sheet === sheet && i.field === field ? { ...i, sources, kind: kindFor(sources.length), edited: true } : i,
    ),
  };
}

/**
 * Brings an uploaded, corrected copy of the suggestions in. Only rows that really differ are changed (and tagged
 * edited); case and spaces do not count. Rows the target does not have are ignored and reported.
 */
export function applyCorrections(
  existing: Proposal | undefined,
  uploaded: Proposal,
): { proposal: Proposal; changed: number; ignored: string[] } {
  if (!existing) return { proposal: uploaded, changed: uploaded.items.length, ignored: [] };
  let changed = 0;
  const ignored: string[] = [];
  const items = [...existing.items];
  for (const u of uploaded.items) {
    const at = items.findIndex((i) => i.sheet === u.sheet && i.field === u.field);
    if (at < 0) {
      ignored.push(`${u.sheet}.${u.field}`);
      continue;
    }
    const current = items[at]!;
    if (same(current.sources, u.sources)) continue;
    items[at] = { ...current, sources: u.sources, kind: kindFor(u.sources.length), edited: true };
    changed += 1;
  }
  return { proposal: { ...existing, items }, changed, ignored };
}

/** A row worth a second look: Claude was not sure and the user has not touched it. */
export const isUnsure = (i: ProposalItem): boolean => i.edited !== true && i.confidence !== 'high';

/** The table list that follows the suggestions. Descriptions are kept from the previous list. */
export function rebuildTablePlan(p: Proposal, plan: TablePlan | undefined, at: string): TablePlan {
  const descriptions = new Map<string, string>();
  for (const t of plan?.tables ?? []) descriptions.set(t.table.toUpperCase(), t.description);
  const built = tablePlanFromProposal(p, descriptions, at);
  return { ...built, status: p.finalizedAt ? 'accepted' : 'proposed' };
}
