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
  /** What the field's mapping looked like when the card was made; the card is not applied if it changed since. */
  base?: string | undefined;
}

/** A comparable text for the mapping of one field ('' when it has none). */
export const mappingFingerprint = (m: unknown): string => (m === undefined ? '' : JSON.stringify(m));

const targetName = (f: Pick<TargetField, 'displayName' | 'technicalName'>): string => f.technicalName ?? f.displayName;
const sourceName = (f: Pick<SourceField, 'displayName' | 'technicalName'>): string => f.technicalName ?? f.displayName;
const same = (a: string | undefined, b: string | undefined): boolean =>
  a !== undefined && b !== undefined && a.trim().toLowerCase() === b.trim().toLowerCase();

/** The name appears in the text as a whole word (letters and digits around it do not count). */
function mentions(text: string, name: string | undefined): boolean {
  if (!name || name.trim().length < 2) return false;
  const esc = name.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^\\p{L}\\p{N}])${esc}($|[^\\p{L}\\p{N}])`, 'iu').test(text);
}

const KIND: Record<string, MapAssistRequest['current'][number]['kind']> = {
  direct: 'direct',
  constant: 'constant',
  lookup: 'lookup',
  conditional: 'conditional',
  routine: 'routine',
};

/** Why a request cannot be built right now, in words; undefined when it can. */
export function mapAssistBlock(state: StudioState, scope: ChatScope): string | undefined {
  const project = state.project;
  const structure = project.targetDefinition?.structures.find((s) => s.id === scope.structureId);
  if (!structure) return 'There is no target structure to talk about yet.';
  if (structure.fields.length === 0) return `The structure ${structure.displayName} has no fields.`;
  if (!project.sourceDefinitions.some((s) => s.datasets.some((d) => d.fields.length > 0)))
    return 'There are no source tables yet. Give the source structure first, so Claude has something to map from.';
  return undefined;
}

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
    history: args.history.slice(-6).map((m) => ({ ...m, text: m.text.slice(0, 4000) })),
    scope: { sheet: structure.displayName, ...(field ? { field: targetName(field) } : {}) },
    target: { name: full.target.name, sheets: [sheet] },
    sourceTables: full.sourceTables,
    // With a field selected, only its own mapping is sent; for a structure, the mappings of its fields.
    current: (field ? current.filter((c) => same(c.field, targetName(field))) : current).slice(0, 200),
  };
}

const ACTIONS = new Set(['setDirect', 'setConstant', 'remove']);
const isText = (v: unknown): v is string => typeof v === 'string';

/** Reads what the bridge returned as changes, dropping any entry that is not shaped like a change. */
export function parseChanges(raw: unknown): { changes: MapChange[]; dropped: string[] } {
  const changes: MapChange[] = [];
  const dropped: string[] = [];
  if (!Array.isArray(raw)) return { changes, dropped: raw === undefined ? [] : ['The changes were not a list.'] };
  raw.forEach((c: unknown, i) => {
    const o = (c ?? {}) as Record<string, unknown>;
    const src = o['source'] as Record<string, unknown> | undefined;
    const okSource = src === undefined || (isText(src['table']) && isText(src['field']));
    if (!isText(o['sheet']) || !isText(o['field']) || !isText(o['action']) || !ACTIONS.has(o['action']) || !okSource ||
        (o['constantText'] !== undefined && !isText(o['constantText']))) {
      dropped.push(`Change ${i + 1} was not understood.`);
      return;
    }
    changes.push({
      sheet: o['sheet'],
      field: o['field'],
      action: o['action'] as MapChange['action'],
      ...(src ? { source: { table: src['table'] as string, field: src['field'] as string } } : {}),
      ...(isText(o['constantText']) ? { constantText: o['constantText'] } : {}),
      why: isText(o['why']) ? o['why'] : '',
    });
  });
  return { changes, dropped };
}

/** Checks every proposed change against the project and the user's message. A change is dropped, with the reason, when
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
    if (c.action === 'setConstant') {
      if ((c.constantText ?? '').trim() === '') {
        dropped.push(`${label}: a constant needs a value.`);
        continue;
      }
      const trial = draftToMapping(project, structure.id, field.id, { type: 'constant', value: c.constantText ?? '', datatype: field.datatype, blank: false });
      if (!trial.ok) {
        dropped.push(`${label}: the field cannot hold "${c.constantText}" (${trial.problems.join(' ')}).`);
        continue;
      }
    }
    const existing = project.mappingDefinition.mappings.find((m) => m.targetStructureId === structure.id && m.targetFieldId === field.id);
    if (c.action === 'remove' && !existing) {
      dropped.push(`${label}: there is no mapping to remove.`);
      continue;
    }
    const replacesApproved = existing?.status === 'mapped';
    if (replacesApproved) {
      const asked =
        scope.fieldId === field.id || mentions(question, field.displayName) || mentions(question, field.technicalName);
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
      base: mappingFingerprint(existing),
    });
  }
  return { cards, dropped };
}

/**
 * Applies one card after checking it again against the project as it is now: the target must still exist and a mapping
 * the user approved since the card was made is not replaced silently. Says whether anything changed, and why not.
 */
export function applyCard(project: Project, card: ChangeCard, at: string): { project: Project; ok: boolean; reason?: string } {
  const field = project.targetDefinition?.structures
    .find((s) => s.id === card.structureId)
    ?.fields.find((f) => f.id === card.fieldId);
  if (!field) return { project, ok: false, reason: 'The target field is gone.' };
  const existing = project.mappingDefinition.mappings.find((m) => m.targetStructureId === card.structureId && m.targetFieldId === card.fieldId);
  if (existing?.status === 'mapped' && !card.replacesApproved)
    return { project, ok: false, reason: 'This mapping was approved since the answer. Ask again about this field.' };
  if (card.action === 'remove' && !existing) return { project, ok: false, reason: 'There is no mapping to remove any more.' };
  if (card.base !== undefined && mappingFingerprint(existing) !== card.base)
    return { project, ok: false, reason: 'This mapping changed since the answer. Ask again about this field.' };
  const next = applyChange(project, card, at);
  return next === project ? { project, ok: false, reason: 'The change could not be applied.' } : { project: next, ok: true };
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
