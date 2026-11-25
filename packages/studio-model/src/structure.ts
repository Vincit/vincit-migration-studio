import type { FieldDictionary } from '@mms/file-import';
import type { TablePlan } from './table-plan.js';

/**
 * Which of the tables the finalized suggestions need have a structure yet. Names are compared without regard to
 * case. A table in the file that nobody needs is in neither list.
 */
export function structureStatus(
  plan: TablePlan | undefined,
  dictionary: FieldDictionary | undefined,
): { needed: string[]; received: string[]; missing: string[] } {
  const have = new Set((dictionary?.entries ?? []).map((e) => e.table.toUpperCase()));
  const needed = (plan?.tables ?? []).map((t) => t.table);
  return {
    needed,
    received: needed.filter((n) => have.has(n.toUpperCase())),
    missing: needed.filter((n) => !have.has(n.toUpperCase())),
  };
}
