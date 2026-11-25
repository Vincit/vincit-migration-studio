import { scoreProposal } from './proposal.js';
import type { StudioState } from './state.js';
import { structureStatus } from './structure.js';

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
  counts: { green: number; yellow: number; red: number; na: number };
  /** Mappings in the project (needs review or approved). */
  mapped: number;
}

/** What generating the mapping would do, or did: how much structure there is and how the suggestions score. */
export function generationSummary(state: StudioState): GenerationSummary {
  const status = structureStatus(state.tablePlan, state.dictionary);
  const reason = generationBlock(state);
  const counts = { green: 0, yellow: 0, red: 0, na: 0 };
  if (state.proposal) {
    for (const s of scoreProposal(state.project, state.proposal, { plan: state.tablePlan, dictionary: state.dictionary })) {
      counts[s.band]++;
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
