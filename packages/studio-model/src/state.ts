import {
  IsoDateTimeSchema,
  type Diagnostic,
  type LookupDefinition,
  type FieldMapping,
  type ParentLink,
  type Project,
  type Relationship,
  type RowGeneration,
  type SourceRows,
  type TargetDefinition,
  type SourceDefinition,
  type SourceDataset,
} from '@mms/mapping-core';
import { applyFieldDictionary, sourceFromDictionary, STRUCTURE_SOURCE_ID, type FieldDictionary, type ImportedSource } from '@mms/file-import';
import { suggestRelationships, type DatasetData } from '@mms/relationships';
import type { TestRunResult } from '@mms/test-engine';
import { pruneDangling, removeMapping, upsertLookup, upsertMapping } from './edit.js';
import type { Workspace } from './persistence.js';
import type { TablePlan } from './table-plan.js';
import { applyProposal, approveProposal, scoreProposal, type Band, type Proposal, type ProposalItem } from './proposal.js';
import { applyCorrections, editSuggestion, rebuildTablePlan, targetFieldKeys } from './suggestions.js';
import { mergeProposal } from './fill.js';
import { applyGapAnswers, generationBlock } from './generate.js';
import { structureStatus } from './structure.js';
import { capChat, setCard, undoKey, type ChatEntry, type ChatUndo } from './chat-history.js';
import { applyCard } from './map-chat.js';
import { alignAttached, matchTables, type AttachedFile, type UnmatchedFile } from './attach.js';
import {
  markSnapshot,
  restoreSnapshot,
  type SnapshotMarker,
  type SnapshotRecord,
} from './snapshots.js';

/**
 * Everything the app knows. Row data stays here (in memory) and is never part of the project.
 * All changes go through `reduce`, a pure function, so the behavior can be tested without a browser.
 */
export interface StudioState {
  project: Project;
  /** Rows by dataset ID. */
  data: Readonly<Record<string, SourceRows>>;
  dictionary: FieldDictionary | undefined;
  /** Import and dictionary diagnostics by source ID (and "dictionary"). */
  importDiagnostics: Readonly<Record<string, readonly Diagnostic[]>>;
  /** Why a suggested relationship was proposed, by relationship ID. */
  suggestionNotes: Readonly<
    Record<string, { score: number; evidence: string[]; diagnostics: Diagnostic[] }>
  >;
  /** Saved snapshots, oldest first. Immutable; only their marker changes. */
  snapshots: readonly SnapshotRecord[];
  /** Source tables the target needs (step 2 Tables). Saved with the project. */
  tablePlan: TablePlan | undefined;
  /** Proposed mapping (step 4 Map). Advice only until applied. Saved with the project. */
  proposal: Proposal | undefined;
  /** The Map chat, saved with the project. */
  chat: ChatEntry[];
  /** What applied chat cards replaced, so they can be undone in this session. Never saved. */
  chatUndo: Record<string, ChatUndo>;
  /** Files attached to tables, by dataset id, with their manual column fixes. Not saved (rows are not saved). */
  attached: Readonly<Record<string, AttachedFile>>;
  /** Files, or sheets of files, that went to no table, with the reason. */
  unmatched: readonly UnmatchedFile[];
  lastRun: TestRunResult | undefined;
  /** The project changed since lastRun, so its results may be out of date. */
  runStale: boolean;
}

export type StudioAction =
  | { type: 'projectRenamed'; name: string; businessEntity: string; at: string }
  | { type: 'sourceAdded'; imported: ImportedSource; at: string }
  | { type: 'sourceRemoved'; sourceId: string; at: string }
  | {
      type: 'dictionaryLoaded';
      dictionary: FieldDictionary;
      diagnostics: readonly Diagnostic[];
      at: string;
    }
  | {
      type: 'relationshipDecided';
      relationshipId: string;
      status: Relationship['status'];
      at: string;
    }
  /** Rejects every join that is still only suggested. Confirmed joins stay. */
  | { type: 'relationshipsRejectedAll'; at: string }
  | {
      type: 'relationshipJoinType';
      relationshipId: string;
      joinType: Relationship['joinType'];
      at: string;
    }
  | { type: 'targetLoaded'; target: TargetDefinition; at: string }
  | {
      type: 'structureSettings';
      structureId: string;
      generation: RowGeneration | null;
      parent: ParentLink | null;
      /** Default date layout of the structure. Left as it is when absent, removed when null. */
      dateFormat?: string | null;
      at: string;
    }
  | {
      type: 'targetFieldFormat';
      structureId: string;
      fieldId: string;
      /** The date layout the field expects; null removes it. */
      dateFormat: string | null;
      at: string;
    }
  | {
      type: 'mappingSaved';
      mapping: FieldMapping;
      lookups?: readonly LookupDefinition[];
      at: string;
    }
  | { type: 'mappingRemoved'; structureId: string; fieldId: string; at: string }
  | { type: 'lookupSaved'; lookup: LookupDefinition; at: string }
  | { type: 'snapshotSaved'; record: SnapshotRecord }
  | { type: 'snapshotMarked'; snapshotId: string; marker: SnapshotMarker; at: string }
  | { type: 'snapshotRestored'; snapshotId: string; at: string }
  | { type: 'tablePlanSet'; plan: TablePlan }
  | { type: 'tablePlanAccepted' }
  | { type: 'tablePlanCleared' }
  | { type: 'proposalSet'; proposal: Proposal }
  | { type: 'proposalCleared' }
  | { type: 'suggestionEdited'; sheet: string; field: string; sources: { table: string; field: string }[]; at: string }
  | { type: 'suggestionsCorrected'; uploaded: Proposal; at: string }
  /** Answers from Claude arriving while the user may already be editing: merged into the current suggestions. */
  | { type: 'proposalMerged'; items: ProposalItem[]; descriptions: [string, string][]; at: string }
  | { type: 'suggestionsFinalized'; at: string }
  | { type: 'suggestionsReopened' }
  /** Builds source datasets from the received structures, then applies the confident suggestions as mappings. */
  /** Builds the source tables from the received structures. No mapping is created. */
  | { type: 'structureApplied'; at: string; force?: boolean }
  | { type: 'mappingGenerated'; at: string; force?: boolean }
  /** Claude's answers for suggestions that named a field the received structure does not have. */
  | { type: 'gapsAnswered'; items: ProposalItem[]; at: string }
  /** Turns the direct proposals in these bands into "needs review" mappings. */
  | { type: 'proposalApplied'; bands: readonly Band[]; at: string }
  | { type: 'proposalApproved'; bands: readonly Band[]; at: string }
  | { type: 'workspaceLoaded'; workspace: Workspace }
  | { type: 'rowsAttached'; imported: ImportedSource; at: string }
  | { type: 'filesAttached'; imported: ImportedSource; at: string }
  | { type: 'fileAssigned'; key: string; datasetId: string; at: string }
  | { type: 'columnFixed'; datasetId: string; columnId: string; /** '' = ignore the column */ fieldId: string; at: string }
  | { type: 'unmatchedAdded'; key: string; at: string }
  | { type: 'projectReset'; id: string; name: string; businessEntity: string; at: string }
  | { type: 'projectEdited'; project: Project }
  | { type: 'chatAppended'; entries: ChatEntry[] }
  | { type: 'chatApplied'; entryId: string; cardIds: string[]; at: string }
  | { type: 'chatCardSkipped'; entryId: string; cardId: string }
  | { type: 'chatUndone'; entryId: string; cardId: string; at: string }
  | { type: 'chatCleared' }
  | { type: 'undoRestored'; project: Project; data: StudioState['data']; attached: StudioState['attached']; at: string }
  | { type: 'runFinished'; run: TestRunResult };

export function createStudioState(args: {
  id: string;
  name: string;
  businessEntity: string;
  at: string;
}): StudioState {
  const at = IsoDateTimeSchema.parse(args.at);
  return {
    project: {
      id: args.id as Project['id'],
      name: args.name,
      businessEntity: args.businessEntity,
      projectState: 'draft',
      createdAt: at,
      updatedAt: at,
      sourceDefinitions: [],
      mappingDefinition: {
        id: 'md-1' as Project['mappingDefinition']['id'],
        mappings: [],
        relationships: [],
        routineReferences: [],
        lookupReferences: [],
        validationRules: [],
      },
      routines: [],
      lookups: [],
    },
    data: {},
    dictionary: undefined,
    importDiagnostics: {},
    suggestionNotes: {},
    snapshots: [],
    tablePlan: undefined,
    proposal: undefined,
    chat: [],
    chatUndo: {},
    lastRun: undefined,
    attached: {},
    unmatched: [],
    runStale: false,
  };
}

const withProject = (
  s: StudioState,
  project: Project,
  extra: Partial<StudioState> = {},
): StudioState => ({
  ...s,
  ...extra,
  project,
  runStale: s.lastRun !== undefined,
});

function allDatasets(state: StudioState): DatasetData[] {
  return state.project.sourceDefinitions.flatMap((s) =>
    s.datasets.flatMap((dataset) => {
      const rows = state.data[dataset.id];
      return rows ? [{ dataset, rows }] : [];
    }),
  );
}

/**
 * Keeps relationship suggestions in step with the sources. Decided relationships (confirmed or rejected) are never
 * overwritten; suggested ones are refreshed (for example when a field dictionary adds technical names).
 */
function syncRelationships(state: StudioState, at: string): StudioState {
  const suggestions = suggestRelationships(allDatasets(state));
  const existing = state.project.mappingDefinition.relationships;
  const decided = existing.filter((r) => r.status !== 'suggested');
  const decidedIds = new Set(decided.map((r) => r.id as string));
  const fresh = suggestions
    .filter((x) => !decidedIds.has(x.relationship.id))
    .map((x) => x.relationship);
  const notes = Object.fromEntries(
    suggestions.map((x) => [
      x.relationship.id,
      { score: x.score, evidence: x.evidence, diagnostics: x.diagnostics },
    ]),
  );
  const project: Project = {
    ...state.project,
    updatedAt: at as Project['updatedAt'],
    mappingDefinition: {
      ...state.project.mappingDefinition,
      relationships: [...decided, ...fresh],
    },
  };
  return { ...state, project: pruneDangling(project), suggestionNotes: notes };
}

export function reduce(state: StudioState, action: StudioAction): StudioState {
  const stamp = (p: Project, at: string): Project => ({
    ...p,
    updatedAt: at as Project['updatedAt'],
  });
  switch (action.type) {
    case 'projectRenamed':
      return withProject(
        state,
        stamp(
          { ...state.project, name: action.name, businessEntity: action.businessEntity },
          action.at,
        ),
      );

    case 'sourceAdded': {
      const { source, rows, diagnostics } = action.imported;
      const old = state.project.sourceDefinitions.find((s) => s.id === source.id);
      const oldIds = new Set(old?.datasets.map((d) => d.id as string) ?? []);
      let enriched = source;
      let dictDiagnostics: readonly Diagnostic[] = [];
      // Tables built from structure already come from the dictionary, by name; column order must not relabel them.
      if (state.dictionary && source.id !== STRUCTURE_SOURCE_ID) {
        const applied = applyFieldDictionary(source, state.dictionary);
        enriched = applied.source;
        dictDiagnostics = applied.diagnostics;
      }
      // Reading the same file again keeps the descriptions that were added to its tables and fields.
      if (old) enriched = carryDescriptions(enriched, old);
      const data: Record<string, SourceRows> = Object.fromEntries(
        Object.entries(state.data).filter(([id]) => !oldIds.has(id)),
      );
      // Tables built from structure keep their attached rows, put into the new field order.
      if (source.id === STRUCTURE_SOURCE_ID) {
        for (const d of enriched.datasets) {
          const file = state.attached[d.id];
          const again = file ? alignAttached(d, file) : undefined;
          if (again?.ok) {
            data[d.id] = { datasetId: d.id, fieldIds: d.fields.map((f) => f.id), rows: again.rows };
            continue;
          }
          const kept = state.data[d.id];
          if (!kept || !oldIds.has(d.id)) continue;
          const at = new Map(kept.fieldIds.map((id, i) => [id as string, i] as const));
          data[d.id] = {
            datasetId: d.id,
            fieldIds: d.fields.map((f) => f.id),
            rows: kept.rows.map((row) => d.fields.map((f) => (at.has(f.id) ? (row[at.get(f.id)!] ?? null) : null))),
          };
        }
      }
      for (const r of rows) data[r.datasetId] = r;
      const sources = old
        ? state.project.sourceDefinitions.map((s) => (s.id === source.id ? enriched : s))
        : [...state.project.sourceDefinitions, enriched];
      const next = withProject(
        state,
        stamp({ ...state.project, sourceDefinitions: sources }, action.at),
        {
          data,
          importDiagnostics: {
            ...state.importDiagnostics,
            [source.id]: [...diagnostics, ...dictDiagnostics],
          },
        },
      );
      return syncRelationships(next, action.at);
    }

    case 'sourceRemoved': {
      const gone = state.project.sourceDefinitions.find((s) => s.id === action.sourceId);
      if (!gone) return state;
      const ids = new Set(gone.datasets.map((d) => d.id as string));
      const attachedLeft = Object.fromEntries(Object.entries(state.attached).filter(([id]) => !ids.has(id)));
      const data = Object.fromEntries(Object.entries(state.data).filter(([id]) => !ids.has(id)));
      const diag = Object.fromEntries(
        Object.entries(state.importDiagnostics).filter(([k]) => k !== action.sourceId),
      );
      const project = pruneDangling(
        stamp(
          {
            ...state.project,
            sourceDefinitions: state.project.sourceDefinitions.filter(
              (s) => s.id !== action.sourceId,
            ),
          },
          action.at,
        ),
      );
      return syncRelationships(
        withProject(state, project, { data, importDiagnostics: diag, attached: attachedLeft }),
        action.at,
      );
    }

    case 'dictionaryLoaded': {
      const diagnostics: Record<string, readonly Diagnostic[]> = {
        ...state.importDiagnostics,
        dictionary: action.diagnostics,
      };
      let sources = state.project.sourceDefinitions;
      sources = sources.map((s) => {
        // Tables built from structure are rebuilt by name when the mapping is generated; column-order enrichment
        // would relabel their fields when a structure gains or loses a field.
        if (s.id === STRUCTURE_SOURCE_ID) return s;
        const applied = applyFieldDictionary(s, action.dictionary);
        diagnostics[s.id] = [
          ...(state.importDiagnostics[s.id] ?? []).filter((d) => !d.code.startsWith('DICT_')),
          ...applied.diagnostics,
        ];
        return applied.source;
      });
      const next = withProject(
        state,
        stamp({ ...state.project, sourceDefinitions: sources }, action.at),
        { dictionary: action.dictionary, importDiagnostics: diagnostics },
      );
      return syncRelationships(next, action.at);
    }

    case 'relationshipsRejectedAll': {
      const relationships = state.project.mappingDefinition.relationships.map((r) =>
        r.status === 'suggested' ? { ...r, status: 'rejected' as const } : r,
      );
      return withProject(
        state,
        stamp(
          {
            ...state.project,
            mappingDefinition: { ...state.project.mappingDefinition, relationships },
          },
          action.at,
        ),
      );
    }

    case 'relationshipDecided': {
      const relationships = state.project.mappingDefinition.relationships.map((r) =>
        r.id === action.relationshipId ? { ...r, status: action.status } : r,
      );
      return withProject(
        state,
        stamp(
          {
            ...state.project,
            mappingDefinition: { ...state.project.mappingDefinition, relationships },
          },
          action.at,
        ),
      );
    }

    case 'relationshipJoinType': {
      const relationships = state.project.mappingDefinition.relationships.map((r) =>
        r.id === action.relationshipId ? { ...r, joinType: action.joinType } : r,
      );
      return withProject(
        state,
        stamp(
          {
            ...state.project,
            mappingDefinition: { ...state.project.mappingDefinition, relationships },
          },
          action.at,
        ),
      );
    }

    case 'targetLoaded': {
      const previous = new Map(
        (state.project.targetDefinition?.structures ?? []).map((s) => [s.id as string, s]),
      );
      const structures = action.target.structures.map((s) => {
        const old = previous.get(s.id);
        return {
          ...s,
          ...(old?.generation && !s.generation ? { generation: old.generation } : {}),
          ...(old?.parent && !s.parent ? { parent: old.parent } : {}),
          ...(old?.dateFormat && !s.dateFormat ? { dateFormat: old.dateFormat } : {}),
          fields: s.fields.map((f) => {
            const was = old?.fields.find((x) => x.id === f.id)?.dateFormat;
            return was && !f.dateFormat ? { ...f, dateFormat: was } : f;
          }),
        };
      });
      const project = pruneDangling(
        stamp({ ...state.project, targetDefinition: { ...action.target, structures } }, action.at),
      );
      return withProject(state, project);
    }

    case 'structureSettings': {
      const target = state.project.targetDefinition;
      if (!target) return state;
      const structures = target.structures.map((s) => {
        if (s.id !== action.structureId) return s;
        const copy = { ...s };
        delete copy.generation;
        delete copy.parent;
        if (action.dateFormat !== undefined) delete copy.dateFormat;
        return {
          ...copy,
          ...(action.dateFormat ? { dateFormat: action.dateFormat } : {}),
          ...(action.generation ? { generation: action.generation } : {}),
          ...(action.parent ? { parent: action.parent } : {}),
        };
      });
      return withProject(
        state,
        stamp({ ...state.project, targetDefinition: { ...target, structures } }, action.at),
      );
    }

    case 'targetFieldFormat': {
      const target = state.project.targetDefinition;
      if (!target) return state;
      const structures = target.structures.map((s) =>
        s.id !== action.structureId
          ? s
          : {
              ...s,
              fields: s.fields.map((f) => {
                if (f.id !== action.fieldId) return f;
                const next = { ...f };
                delete next.dateFormat;
                return action.dateFormat ? { ...next, dateFormat: action.dateFormat } : next;
              }),
            },
      );
      return withProject(
        state,
        stamp({ ...state.project, targetDefinition: { ...target, structures } }, action.at),
      );
    }

    case 'mappingSaved': {
      let project = state.project;
      for (const l of action.lookups ?? []) project = upsertLookup(project, l, action.at);
      return withProject(state, upsertMapping(project, action.mapping, action.at));
    }

    case 'mappingRemoved':
      return withProject(
        state,
        removeMapping(state.project, action.structureId, action.fieldId, action.at),
      );

    case 'lookupSaved':
      return withProject(state, upsertLookup(state.project, action.lookup, action.at));

    case 'snapshotSaved':
      if (state.snapshots.some((r) => r.snapshot.id === action.record.snapshot.id)) return state;
      return { ...state, snapshots: [...state.snapshots, action.record] };

    case 'snapshotMarked': {
      if (!state.snapshots.some((r) => r.snapshot.id === action.snapshotId)) return state;
      return {
        ...state,
        snapshots: state.snapshots.map((r) =>
          r.snapshot.id === action.snapshotId ? markSnapshot(r, action.marker, action.at) : r,
        ),
      };
    }

    case 'snapshotRestored': {
      const record = state.snapshots.find((r) => r.snapshot.id === action.snapshotId);
      if (!record) return state;
      const project = pruneDangling(restoreSnapshot(state.project, record.snapshot, action.at));
      const ids = new Set(
        project.sourceDefinitions.flatMap((x) => x.datasets.map((d) => d.id as string)),
      );
      const data = Object.fromEntries(Object.entries(state.data).filter(([id]) => ids.has(id)));
      return withProject(state, project, { data });
    }

    case 'tablePlanSet':
      return { ...state, tablePlan: action.plan };

    case 'tablePlanAccepted':
      return state.tablePlan
        ? { ...state, tablePlan: { ...state.tablePlan, status: 'accepted' } }
        : state;

    case 'tablePlanCleared':
      return { ...state, tablePlan: undefined };

    case 'proposalSet':
      return state.proposal?.finalizedAt ? state : { ...state, proposal: action.proposal };

    case 'proposalCleared':
      return state.proposal?.finalizedAt ? state : { ...state, proposal: undefined };

    case 'proposalMerged': {
      if (state.proposal?.finalizedAt) return state;
      const proposal = mergeProposal(state.proposal, action.items, action.at);
      return {
        ...state,
        proposal,
        tablePlan: rebuildTablePlan(proposal, state.tablePlan, action.at, new Map(action.descriptions)),
      };
    }

    case 'suggestionEdited': {
      if (!state.proposal || state.proposal.finalizedAt) return state;
      const proposal = editSuggestion(state.proposal, action.sheet, action.field, action.sources);
      return proposal === state.proposal
        ? state
        : { ...state, proposal, tablePlan: rebuildTablePlan(proposal, state.tablePlan, action.at) };
    }

    case 'suggestionsCorrected': {
      if (state.proposal?.finalizedAt) return state;
      const { proposal } = applyCorrections(state.proposal, action.uploaded, targetFieldKeys(state.project));
      return { ...state, proposal, tablePlan: rebuildTablePlan(proposal, state.tablePlan, action.at) };
    }

    case 'suggestionsFinalized': {
      if (!state.proposal || state.proposal.items.length === 0 || state.proposal.finalizedAt) return state;
      const proposal = { ...state.proposal, finalizedAt: action.at };
      const next = { ...state, proposal, tablePlan: rebuildTablePlan(proposal, state.tablePlan, action.at) };
      // Structure that is already there becomes source tables as soon as the suggestions are final.
      return reduce(next, { type: 'structureApplied', at: action.at });
    }

    case 'structureApplied': {
      if (generationBlock(state) !== undefined || !state.dictionary) return state;
      return reduce(state, {
        type: 'sourceAdded',
        imported: structureImport(state, action.force === true),
        at: action.at,
      });
    }

    case 'mappingGenerated': {
      // Pre-fill needs the tables rebuilt in full; with mappings that would be lost it waits for the user's go-ahead.
      if (generationBlock(state) !== undefined || (action.force !== true && generationRemovals(state).length > 0)) return state;
      const withSource = reduce(state, { type: 'structureApplied', at: action.at, ...(action.force ? { force: true } : {}) });
      return reduce(withSource, { type: 'proposalApplied', bands: ['green', 'yellow'], at: action.at });
    }

    case 'gapsAnswered': {
      const items = applyGapAnswers(state, action.items);
      if (!items || !state.proposal) return state;
      const next = { ...state, proposal: { ...state.proposal, items } };
      return reduce(next, { type: 'proposalApplied', bands: ['green', 'yellow'], at: action.at });
    }

    case 'suggestionsReopened': {
      if (!state.proposal?.finalizedAt) return state;
      const reopened: Proposal = { ...state.proposal };
      delete reopened.finalizedAt;
      return { ...state, proposal: reopened, tablePlan: rebuildTablePlan(reopened, state.tablePlan, state.proposal.finalizedAt) };
    }

    case 'proposalApplied': {
      if (!state.proposal) return state;
      const scored = scoreProposal(state.project, state.proposal, {
        plan: state.tablePlan,
        dictionary: state.dictionary,
      });
      const r = applyProposal(state.project, scored, action.bands, action.at);
      return r.applied === 0 ? state : withProject(state, r.project);
    }

    case 'proposalApproved': {
      if (!state.proposal) return state;
      const scored = scoreProposal(state.project, state.proposal, {
        plan: state.tablePlan,
        dictionary: state.dictionary,
      });
      const r = approveProposal(state.project, scored, action.bands, action.at);
      return r.approved === 0 ? state : withProject(state, r.project);
    }

    case 'workspaceLoaded':
      return {
        ...createStudioState({
          id: action.workspace.project.id,
          name: action.workspace.project.name,
          businessEntity: action.workspace.project.businessEntity,
          at: action.workspace.project.createdAt,
        }),
        project: action.workspace.project,
        snapshots: action.workspace.snapshots,
        dictionary: action.workspace.dictionary,
        tablePlan: action.workspace.tablePlan,
        proposal: action.workspace.proposal,
        chat: action.workspace.chat ?? [],
      };

    case 'filesAttached': {
      const all = state.project.sourceDefinitions.flatMap((x) => x.datasets);
      const matches = matchTables(
        all.map((d) => ({ id: d.id as string, name: d.name })),
        action.imported.source.datasets.map((d) => ({ id: d.id as string, name: d.name })),
      );
      let next = state;
      // A table takes one sheet per attach: the first. A second sheet for the same table waits, so it never replaces
      // the first without the user choosing it.
      const filled = new Set<string>();
      for (const m of matches) {
        const key = `${action.imported.source.id}/${m.incomingId}`;
        const ds = all.find((d) => d.id === m.datasetId);
        const file: AttachedFile = { imported: action.imported, incomingId: m.incomingId, overrides: {} };
        if (ds && filled.has(ds.id as string)) {
          next = keepUnmatched(next, { key, imported: action.imported, incomingId: m.incomingId, name: m.incomingName, reason: `Another sheet of this file already fills "${ds.name}". Assign this one by hand if you meant it instead.` });
          continue;
        }
        if (!ds) {
          next = keepUnmatched(next, { key, imported: action.imported, incomingId: m.incomingId, name: m.incomingName, reason: 'It matches no table of this project.' });
          continue;
        }
        next = attachFile(next, ds, file, key);
        const got = next.attached[ds.id as string];
        if (got?.imported === action.imported && got.incomingId === m.incomingId) filled.add(ds.id as string);
      }
      return next === state ? state : syncRelationships(next, action.at);
    }

    case 'fileAssigned': {
      const u = state.unmatched.find((x) => x.key === action.key);
      const ds = state.project.sourceDefinitions.flatMap((x) => x.datasets).find((d) => d.id === action.datasetId);
      if (!u || !ds) return state;
      return syncRelationships(
        attachFile(state, ds, { imported: u.imported, incomingId: u.incomingId, overrides: {} }, u.key),
        action.at,
      );
    }

    case 'columnFixed': {
      const file = state.attached[action.datasetId];
      const ds = state.project.sourceDefinitions.flatMap((x) => x.datasets).find((d) => d.id === action.datasetId);
      if (!file || !ds) return state;
      // One column per field: a new pick replaces an earlier pick for the same field, and '' ignores the column.
      const overrides = Object.fromEntries(
        Object.entries(file.overrides).filter(([col, f]) => col !== action.columnId && f !== action.fieldId),
      );
      if (action.fieldId !== '') overrides[action.columnId] = action.fieldId;
      return syncRelationships(
        attachFile(state, ds, { ...file, overrides }, `${file.imported.source.id}/${file.incomingId}`),
        action.at,
      );
    }

    case 'unmatchedAdded': {
      const u = state.unmatched.find((x) => x.key === action.key);
      if (!u) return state;
      // Only this dataset of the file becomes a table; the other sheets went where they matched.
      const only: ImportedSource = {
        ...u.imported,
        source: { ...u.imported.source, datasets: u.imported.source.datasets.filter((d) => d.id === u.incomingId) },
        rows: u.imported.rows.filter((r) => r.datasetId === u.incomingId),
      };
      const old = state.project.sourceDefinitions.find((s) => s.id === only.source.id);
      const merged: ImportedSource = old
        ? {
            ...only,
            source: { ...only.source, datasets: [...old.datasets.filter((d) => d.id !== u.incomingId), ...only.source.datasets] },
            rows: [...Object.values(state.data).filter((r) => old.datasets.some((d) => d.id === r.datasetId && d.id !== u.incomingId)), ...only.rows],
          }
        : only;
      const added = reduce(state, { type: 'sourceAdded', imported: merged, at: action.at });
      return { ...added, unmatched: added.unmatched.filter((x) => x.key !== action.key) };
    }

    case 'rowsAttached': {
      // With tables built from structure, a reopened project attaches its files by name like a new upload.
      if (state.project.sourceDefinitions.some((s) => s.id === STRUCTURE_SOURCE_ID))
        return reduce(state, { type: 'filesAttached', imported: action.imported, at: action.at });
      const diagnostics: Diagnostic[] = [];
      const data: Record<string, SourceRows> = { ...state.data };
      const datasets = new Map(
        state.project.sourceDefinitions
          .flatMap((x) => x.datasets)
          .map((d) => [d.id as string, d] as const),
      );
      for (const r of action.imported.rows) {
        const ds = datasets.get(r.datasetId);
        const incoming = action.imported.source.datasets.find((d) => d.id === r.datasetId);
        if (!ds || !incoming) {
          diagnostics.push({
            severity: 'warning',
            code: 'ATTACH_UNKNOWN_DATASET',
            message: `The file's data "${incoming?.name ?? r.datasetId}" does not match any dataset of this project, so it was not used.`,
          });
          continue;
        }
        const expected = ds.fields.map((f) => f.displayName);
        const found = incoming.fields.map((f) => f.displayName);
        if (expected.length !== found.length || expected.some((n, i) => n !== found[i])) {
          diagnostics.push({
            severity: 'error',
            code: 'ATTACH_FIELD_MISMATCH',
            message: `"${ds.name}" does not fit: the project expects the columns ${expected.join(', ')} but the file has ${found.join(', ')}.`,
          });
          continue;
        }
        data[ds.id] = { datasetId: ds.id, fieldIds: ds.fields.map((f) => f.id), rows: r.rows };
      }
      return {
        ...state,
        data,
        importDiagnostics: {
          ...state.importDiagnostics,
          [action.imported.source.id]: [...action.imported.diagnostics, ...diagnostics],
        },
        runStale: state.lastRun !== undefined,
      };
    }

    case 'projectReset':
      return {
        ...createStudioState({
          id: action.id,
          name: action.name,
          businessEntity: action.businessEntity,
          at: action.at,
        }),
      };

    case 'chatAppended':
      return { ...state, chat: capChat([...state.chat, ...action.entries]) };

    case 'chatCardSkipped': {
      const card = state.chat.find((e) => e.id === action.entryId)?.cards?.find((c) => c.card.id === action.cardId);
      return card?.state === 'pending' ? { ...state, chat: setCard(state.chat, action.entryId, action.cardId, 'skipped') } : state;
    }

    case 'chatApplied': {
      // Each card is checked again against the project as it is now; only cards that really changed it are "applied".
      const entry = state.chat.find((e) => e.id === action.entryId);
      if (!entry?.cards) return state;
      let project = state.project;
      let chat = state.chat;
      const chatUndo = { ...state.chatUndo };
      const find = (p: Project, c: { structureId: string; fieldId: string }) =>
        p.mappingDefinition.mappings.find((m) => m.targetStructureId === c.structureId && m.targetFieldId === c.fieldId);
      for (const c of entry.cards) {
        if (c.state !== 'pending' || !action.cardIds.includes(c.card.id)) continue;
        const before = find(project, c.card);
        const r = applyCard(project, c.card, action.at);
        project = r.project;
        chat = setCard(chat, action.entryId, c.card.id, r.ok ? 'applied' : 'failed', r.reason);
        if (r.ok) chatUndo[undoKey(action.entryId, c.card.id)] = { before, after: find(project, c.card) };
      }
      const next = { ...state, chat, chatUndo };
      return project === state.project ? next : withProject(next, project);
    }

    case 'chatUndone': {
      const key = undoKey(action.entryId, action.cardId);
      const undo = state.chatUndo[key];
      const card = state.chat.find((e) => e.id === action.entryId)?.cards?.find((c) => c.card.id === action.cardId);
      if (!undo || card?.state !== 'applied') return state;
      const c = card.card;
      const now = state.project.mappingDefinition.mappings.find((m) => m.targetStructureId === c.structureId && m.targetFieldId === c.fieldId);
      if (JSON.stringify(now) !== JSON.stringify(undo.after))
        return { ...state, chat: setCard(state.chat, action.entryId, c.id, 'applied', 'The mapping changed since, so it was not undone.') };
      const project = undo.before ? upsertMapping(state.project, undo.before, action.at) : removeMapping(state.project, c.structureId, c.fieldId, action.at);
      const rest = { ...state.chatUndo };
      delete rest[key];
      return withProject({ ...state, chat: setCard(state.chat, action.entryId, c.id, 'undone'), chatUndo: rest }, project);
    }

    case 'undoRestored':
      // Undo of a bigger change: the project together with the rows and attached files the change dropped.
      return syncRelationships(withProject({ ...state, data: action.data, attached: action.attached }, action.project), action.at);

    case 'chatCleared':
      return { ...state, chat: [], chatUndo: {} };

    case 'projectEdited':
      // The result of a pure edit (for example from the Visual Mapper). It must already be a consistent project.
      return withProject(state, action.project);

    case 'runFinished':
      return { ...state, lastRun: action.run, runStale: false };
  }
}

/** Datasets of the project whose rows are not loaded (for example after reopening a saved project). */
export function datasetsWithoutData(
  state: Pick<StudioState, 'project' | 'data'>,
): { datasetId: string; name: string; sourceName: string }[] {
  return state.project.sourceDefinitions.flatMap((s) =>
    s.datasets
      .filter((d) => !state.data[d.id])
      .map((d) => ({ datasetId: d.id as string, name: d.name, sourceName: s.name })),
  );
}

/** The tables some mapping reads that have no rows yet: a test or run would see them empty. */
export function mappedDatasetsWithoutData(
  state: Pick<StudioState, 'project' | 'data'>,
): { datasetId: string; name: string }[] {
  const used = new Set(
    state.project.mappingDefinition.mappings.flatMap((m) => m.sourceReferences.map((r) => r.datasetId as string)),
  );
  return datasetsWithoutData(state)
    .filter((d) => used.has(d.datasetId))
    .map((d) => ({ datasetId: d.datasetId, name: d.name }));
}

/** Copies table and field descriptions from an earlier version of a source onto the new one, matched by ID. */
function carryDescriptions(next: SourceDefinition, old: SourceDefinition): SourceDefinition {
  const oldDatasets = new Map(old.datasets.map((d) => [d.id as string, d]));
  return {
    ...next,
    datasets: next.datasets.map((d) => {
      const before = oldDatasets.get(d.id);
      if (!before) return d;
      const fields = new Map(before.fields.map((f) => [f.id as string, f.description]));
      return {
        ...d,
        ...(d.description === undefined && before.description
          ? { description: before.description }
          : {}),
        fields: d.fields.map((f) => {
          const text = fields.get(f.id);
          return f.description === undefined && text ? { ...f, description: text } : f;
        }),
      };
    }),
  };
}

/**
 * The source tables built from the received structures. Normally only tables that lose nothing are replaced: a table
 * that would lose a field (or is no longer received) keeps its earlier shape until the user confirms, so mappings
 * and joins that read from it stay valid. With `force` everything is rebuilt.
 */
function structureImport(state: StudioState, force: boolean): ImportedSource {
  const received = structureStatus(state.tablePlan, state.dictionary).received;
  const full = sourceFromDictionary(state.dictionary!, received);
  const old = state.project.sourceDefinitions.find((s) => s.id === STRUCTURE_SOURCE_ID);
  if (force || !old) return full;
  const fresh = new Map(full.source.datasets.map((d) => [d.id as string, d] as const));
  const datasets = old.datasets.map((o) => {
    const n = fresh.get(o.id);
    fresh.delete(o.id);
    return n && o.fields.every((f) => n.fields.some((x) => x.id === f.id)) ? n : o;
  });
  return { ...full, source: { ...full.source, datasets: [...datasets, ...fresh.values()] } };
}

/**
 * What rebuilding the source tables in full would lose, in words: the target fields whose mappings would be
 * removed (as "Sheet.Field"), confirmed joins (as "Join A to B"), and row generation settings of a target
 * structure (as "Row generation of S"). Empty when nothing would be lost or when generating is not possible yet.
 */
export function generationRemovals(state: StudioState): string[] {
  if (generationBlock(state) !== undefined || !state.dictionary) return [];
  const received = structureStatus(state.tablePlan, state.dictionary).received;
  const after = reduce(state, {
    type: 'sourceAdded',
    imported: sourceFromDictionary(state.dictionary, received),
    at: state.project.updatedAt,
  });
  const keep = new Set(after.project.mappingDefinition.mappings.map((m) => `${m.targetStructureId}/${m.targetFieldId}`));
  const names = new Map<string, string>();
  for (const st of state.project.targetDefinition?.structures ?? []) {
    for (const f of st.fields) names.set(`${st.id}/${f.id}`, `${st.displayName}.${f.technicalName ?? f.displayName}`);
  }
  const lost = state.project.mappingDefinition.mappings
    .filter((m) => !keep.has(`${m.targetStructureId}/${m.targetFieldId}`))
    .map((m) => names.get(`${m.targetStructureId}/${m.targetFieldId}`) ?? `${m.targetStructureId}/${m.targetFieldId}`);
  const datasetName = new Map(state.project.sourceDefinitions.flatMap((s) => s.datasets).map((d) => [d.id as string, d.name] as const));
  const relKept = new Set(after.project.mappingDefinition.relationships.map((r) => r.id as string));
  const joins = state.project.mappingDefinition.relationships
    .filter((r) => r.status === 'confirmed' && !relKept.has(r.id as string))
    .map((r) => `Join ${datasetName.get(r.leftDatasetId) ?? r.leftDatasetId} to ${datasetName.get(r.rightDatasetId) ?? r.rightDatasetId}`);
  const generations = (state.project.targetDefinition?.structures ?? [])
    .filter((st) => {
      const next = after.project.targetDefinition?.structures.find((x) => x.id === st.id);
      return st.generation !== undefined && JSON.stringify(st.generation) !== JSON.stringify(next?.generation);
    })
    .map((st) => `Row generation of ${st.displayName}`);
  return [...lost, ...joins, ...generations];
}


/** Put a file's rows into a table by column name and remember the file, or keep it as unmatched with the reason. */
function attachFile(state: StudioState, ds: SourceDataset, file: AttachedFile, key: string): StudioState {
  const aligned = alignAttached(ds, file);
  if (!aligned?.ok) {
    return keepUnmatched(state, {
      key,
      imported: file.imported,
      incomingId: file.incomingId,
      name: file.imported.source.datasets.find((d) => d.id === file.incomingId)?.name ?? file.incomingId,
      reason: `It has no column that fits "${ds.name}" (columns: ${aligned?.report.extra.join(', ') ?? ''}).`,
    });
  }
  return {
    ...state,
    data: { ...state.data, [ds.id]: { datasetId: ds.id, fieldIds: ds.fields.map((f) => f.id), rows: aligned.rows } },
    attached: { ...state.attached, [ds.id]: file },
    unmatched: state.unmatched.filter((u) => u.key !== key),
    runStale: state.lastRun !== undefined || state.runStale,
  };
}

function keepUnmatched(state: StudioState, u: UnmatchedFile): StudioState {
  return { ...state, unmatched: [...state.unmatched.filter((x) => x.key !== u.key), u] };
}
