import type { Project, TargetField, SourceField } from '@mms/mapping-core';
import { draftToMapping } from './drafts.js';
import { removeMapping, upsertMapping } from './edit.js';
import { buildProposeRequest } from './proposal.js';
import type { StudioState } from './state.js';

/** What the Map chat may send: structure and text, never rows. Mirrors the `map-assist` job input. */
export interface MapAssistRequest {
  entity: string;
  system: string;
  question: string;
  history: { role: 'user' | 'assistant'; text: string }[];
  scope: { sheet: string; field?: string };
  target: { name: string; sheets: { name: string; fields: { name: string; description?: string; type?: string; length?: number; required?: boolean }[] }[] };
  sourceTables: { table: string; description?: string; usedBy?: string[]; fields: { name: string; description?: string; type?: string; length?: number; isKey?: boolean }[] }[];
  current: {
    sheet: string;
    field: string;
    kind: 'direct' | 'constant' | 'lookup' | 'conditional' | 'routine' | 'other' | 'none';
    sources: { table: string; field: string }[];
    constantText?: string;
    status: 'approved' | 'needsReview' | 'draft';
  }[];
}

/** One change Claude proposed, as the schema of the `map-assist` answer. */
export interface MapChange {
  sheet: string;
  field: string;
  action: 'setDirect' | 'setConstant' | 'remove';
  source?: { table: string; field: string } | undefined;
  constantText?: string | undefined;
  why: string;
}

/** The selected field, or the whole structure when no field is selected. */
export interface ChatScope {
  structureId: string;
  fieldId?: string | undefined;
}

/** A change that passed every check and can be shown to the user with ids resolved. */
export interface ChangeCard {
  id: string;
  sheet: string;
  field: string;
  structureId: string;
  fieldId: string;
  action: MapChange['action'];
  source?: { datasetId: string; fieldId: string; label: string } | undefined;
  constantText?: string | undefined;
  why: string;
  /** The row was approved by the user: the card replaces something they accepted. */
  replacesApproved: boolean;
}

const targetName = (f: Pick<TargetField, 'displayName' | 'technicalName'>): string => f.technicalName ?? f.displayName;
const sourceName = (f: Pick<SourceField, 'displayName' | 'technicalName'>): string => f.technicalName ?? f.displayName;
const same = (a: string | undefined, b: string | undefined): boolean =>
  a !== undefined && b !== undefined && a.trim().toLowerCase() === b.trim().toLowerCase();

const KIND: Record<string, MapAssistRequest['current'][number]['kind']> = {
  direct: 'direct',
  constant: 'constant',
  lookup: 'lookup',
  conditional: 'conditional',
  routine: 'routine',
};

export function buildMapAssistRequest(
  state: StudioState,
  args: { entity: string; system: string; question: string; history: MapAssistRequest['history']; scope: ChatScope },
): MapAssistRequest | undefined {
  const project = state.project;
  const structure = project.targetDefinition?.structures.find((s) => s.id === args.scope.structureId);
  const full = buildProposeRequest(project, { entity: args.entity, system: args.system, plan: state.tablePlan });
  if (!structure || !full) return undefined;
  const sheet = full.target.sheets.find((s) => s.name === structure.displayName);
  if (!sheet) return undefined;
  const field = structure.fields.find((f) => f.id === args.scope.fieldId);
  const datasets = project.sourceDefinitions.flatMap((s) => s.datasets);
  const current = structure.fields.map((f) => {
    const m = project.mappingDefinition.mappings.find((x) => x.targetStructureId === structure.id && x.targetFieldId === f.id);
    if (!m) return { sheet: structure.displayName, field: targetName(f), kind: 'none' as const, sources: [], status: 'draft' as const };
    return {
      sheet: structure.displayName,
      field: targetName(f),
      kind: KIND[m.mappingType] ?? ('other' as const),
      sources: m.sourceReferences.flatMap((r) => {
        const d = datasets.find((x) => x.id === r.datasetId);
        const sf = d?.fields.find((x) => x.id === r.fieldId);
        return d && sf ? [{ table: d.name, field: sourceName(sf) }] : [];
      }),
      ...(m.mappingType === 'constant' && m.constant.value !== null ? { constantText: String(m.constant.value) } : {}),
      status: m.status === 'mapped' ? ('approved' as const) : m.status === 'needsReview' ? ('needsReview' as const) : ('draft' as const),
    };
  });
  return {
    entity: args.entity,
    system: args.system,
    question: args.question,
    history: args.history.slice(-6),
    scope: { sheet: structure.displayName, ...(field ? { field: targetName(field) } : {}) },
    target: { name: full.target.name, sheets: [sheet] },
    sourceTables: full.sourceTables,
    current: current.slice(0, 200),
  };
}

/**
 * Checks every proposed change against the project and the user's message. A change is dropped, with the reason, when
 * its target or source does not exist, when it is outside the selected structure, or when it would replace an approved
 * mapping the user did not ask about (the field is not selected and its name is not in the question).
 */
export function validateChanges(
  state: StudioState,
  scope: ChatScope,
  question: string,
  changes: readonly MapChange[],
): { cards: ChangeCard[]; dropped: string[] } {
  const project = state.project;
  const structure = project.targetDefinition?.structures.find((s) => s.id === scope.structureId);
  const datasets = project.sourceDefinitions.flatMap((s) => s.datasets);
  const cards: ChangeCard[] = [];
  const dropped: string[] = [];
  const q = question.toLowerCase();
  for (const c of changes) {
    const label = `${c.sheet}.${c.field}`;
    if (!structure || !same(structure.displayName, c.sheet)) {
      dropped.push(`${label}: outside the selected structure.`);
      continue;
    }
    const field = structure.fields.find((f) => same(targetName(f), c.field) || same(f.displayName, c.field));
    if (!field) {
      dropped.push(`${label}: no such target field.`);
      continue;
    }
    let source: ChangeCard['source'];
    if (c.action === 'setDirect') {
      const d = c.source ? datasets.find((x) => same(x.name, c.source!.table)) : undefined;
      const sf = d && c.source ? d.fields.find((f) => same(sourceName(f), c.source!.field) || same(f.displayName, c.source!.field)) : undefined;
      if (!d || !sf) {
        dropped.push(`${label}: the source ${c.source ? `${c.source.table}.${c.source.field}` : '(none)'} is not in the structure.`);
        continue;
      }
      source = { datasetId: d.id as string, fieldId: sf.id as string, label: `${d.name}.${sourceName(sf)}` };
    }
    if (c.action === 'setConstant' && (c.constantText ?? '').trim() === '') {
      dropped.push(`${label}: a constant needs a value.`);
      continue;
    }
    const existing = project.mappingDefinition.mappings.find((m) => m.targetStructureId === structure.id && m.targetFieldId === field.id);
    const replacesApproved = existing?.status === 'mapped';
    if (replacesApproved) {
      const asked =
        scope.fieldId === field.id ||
        q.includes(field.displayName.toLowerCase()) ||
        (field.technicalName !== undefined && q.includes(field.technicalName.toLowerCase()));
      if (!asked) {
        dropped.push(`${label}: approved, and you did not ask about it.`);
        continue;
      }
    }
    if (cards.some((x) => x.fieldId === field.id)) {
      dropped.push(`${label}: proposed more than once.`);
      continue;
    }
    cards.push({
      id: `${structure.id}/${field.id}`,
      sheet: structure.displayName,
      field: targetName(field),
      structureId: structure.id as string,
      fieldId: field.id as string,
      action: c.action,
      source,
      constantText: c.constantText,
      why: c.why,
      replacesApproved,
    });
  }
  return { cards, dropped };
}

/** Applies one validated card. A new mapping is "needs review": the user still approves it later. */
export function applyChange(project: Project, card: ChangeCard, at: string): Project {
  if (card.action === 'remove') return removeMapping(project, card.structureId, card.fieldId, at);
  const field = project.targetDefinition?.structures
    .find((s) => s.id === card.structureId)
    ?.fields.find((f) => f.id === card.fieldId);
  if (!field) return project;
  const draft =
    card.action === 'setDirect'
      ? ({ type: 'direct', source: card.source ? { datasetId: card.source.datasetId, fieldId: card.source.fieldId } : undefined } as const)
      : ({ type: 'constant', value: card.constantText ?? '', datatype: field.datatype, blank: false } as const);
  const r = draftToMapping(project, card.structureId, card.fieldId, draft, { needsReview: true });
  return r.ok ? upsertMapping(project, r.mapping, at) : project;
}
