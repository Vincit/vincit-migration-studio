import { buildProposeRequest, scoreProposal, type ProposalItem, type ProposeRequest } from './proposal.js';
import type { StudioState } from './state.js';
import { structureStatus } from './structure.js';

const up = (s: string): string => s.trim().toUpperCase();

/** Why the mapping cannot be generated yet, in words; undefined when it can. */
export function generationBlock(state: StudioState): string | undefined {
  if (!state.proposal?.finalizedAt) return 'Finalize the suggestions first';
  if (structureStatus(state.tablePlan, state.dictionary).received.length === 0) return 'No structure received yet';
  return undefined;
}

export interface GenerationSummary {
  ready: boolean;
  reason?: string;
  received: number;
  needed: number;
  missingTables: string[];
  /** Suggestions by confidence against the structure now in the project. */
  counts: { green: number; yellow: number; red: number; na: number; awaitingStructure: number };
  /** Mappings in the project (needs review or approved). */
  mapped: number;
}

/** What generating the mapping would do, or did: how much structure there is and how the suggestions score. */
export function generationSummary(state: StudioState): GenerationSummary {
  const status = structureStatus(state.tablePlan, state.dictionary);
  const reason = generationBlock(state);
  const counts = { green: 0, yellow: 0, red: 0, na: 0, awaitingStructure: 0 };
  const tables = new Set((state.dictionary?.entries ?? []).map((e) => up(e.table)));
  if (state.proposal) {
    for (const s of scoreProposal(state.project, state.proposal, {
      plan: state.tablePlan,
      dictionary: state.dictionary,
      waitingForStructure: true,
    })) {
      // A suggestion naming a table with no structure yet is waiting, whatever its provisional score.
      const waiting =
        (s.item.kind === 'direct' || s.item.kind === 'combine') && s.item.sources.some((x) => !tables.has(up(x.table)));
      // A definite problem in a received table stays red even if another source of the row is still waiting.
      if (waiting && s.band !== 'red') counts.awaitingStructure++;
      else counts[s.band]++;
    }
  }
  return {
    ready: reason === undefined,
    ...(reason !== undefined ? { reason } : {}),
    received: status.received.length,
    needed: status.needed.length,
    missingTables: status.missing,
    counts,
    mapped: state.project.mappingDefinition.mappings.length,
  };
}


/**
 * Suggestions that name a table whose structure is received but a field that is not in it, and that the user has
 * not edited. These are the near-misses Claude may help with. A table with no structure yet is not a gap.
 */
export function suggestionGaps(state: StudioState): ProposalItem[] {
  const entries = state.dictionary?.entries ?? [];
  const tables = new Set(entries.map((e) => up(e.table)));
  const fields = new Set(entries.map((e) => `${up(e.table)}.${up(e.field)}`));
  return (state.proposal?.items ?? []).filter(
    (i) =>
      i.edited !== true &&
      (i.kind === 'direct' || i.kind === 'combine') &&
      i.sources.some((s) => tables.has(up(s.table)) && !fields.has(`${up(s.table)}.${up(s.field)}`)),
  );
}

/**
 * The request for the propose-mapping job, limited to the gap target fields and the tables the gaps name.
 * Structure only. Undefined when there is no gap or no structure dataset yet.
 */
export function buildGapRequest(state: StudioState, args: { entity: string; system: string }): ProposeRequest | undefined {
  const gaps = suggestionGaps(state);
  if (gaps.length === 0) return undefined;
  const full = buildProposeRequest(state.project, { entity: args.entity, system: args.system, plan: state.tablePlan });
  if (!full) return undefined;
  const keys = new Set(gaps.map((g) => `${g.sheet}.${g.field}`));
  const tables = new Set(gaps.flatMap((g) => g.sources.map((s) => up(s.table))));
  const sheets = full.target.sheets
    .map((sh) => ({ ...sh, fields: sh.fields.filter((f) => keys.has(`${sh.name}.${f.name}`)) }))
    .filter((sh) => sh.fields.length > 0);
  const sourceTables = full.sourceTables.filter((t) => tables.has(up(t.table)));
  if (sheets.length === 0 || sourceTables.length === 0) return undefined;
  return { ...full, target: { ...full.target, sheets }, sourceTables };
}

/**
 * Claude's answers for gap rows: only rows that are still gaps, and only answers whose every source exists in the
 * received structure. Everything else is left as it was. The rest of the proposal, including the finalize mark, is
 * untouched.
 */
export function applyGapAnswers(state: StudioState, answers: readonly ProposalItem[]): ProposalItem[] | undefined {
  if (!state.proposal) return undefined;
  const fields = new Set((state.dictionary?.entries ?? []).map((e) => `${up(e.table)}.${up(e.field)}`));
  const gapKeys = new Set(suggestionGaps(state).map((g) => `${g.sheet}.${g.field}`));
  const valid = new Map(
    answers
      .filter(
        (a) =>
          gapKeys.has(`${a.sheet}.${a.field}`) &&
          a.sources.length > 0 &&
          a.sources.every((s) => fields.has(`${up(s.table)}.${up(s.field)}`)),
      )
      .map((a) => [`${a.sheet}.${a.field}`, a] as const),
  );
  if (valid.size === 0) return undefined;
  /** Claude's answer, as a row the user has not edited. */
  const asRow = (a: ProposalItem): ProposalItem => ({
    sheet: a.sheet,
    field: a.field,
    kind: a.kind,
    sources: a.sources,
    rationale: a.rationale,
    viaGap: true,
    ...(a.confidence ? { confidence: a.confidence } : {}),
    ...(a.note ? { note: a.note } : {}),
    ...(a.citations ? { citations: a.citations } : {}),
  });
  return state.proposal.items.map((i) => {
    const a = valid.get(`${i.sheet}.${i.field}`);
    return a ? asRow(a) : i;
  });
}
