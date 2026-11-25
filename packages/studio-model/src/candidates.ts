import type { Project } from '@mms/mapping-core';

export interface SourceCandidate {
  datasetId: string;
  datasetName: string;
  fieldId: string;
  fieldName: string;
  description?: string;
  /** 0 to 1; only fields that share a word with the target field are offered. */
  score: number;
  reasons: string[];
}

/** Small words that say nothing about what a field is. */
const STOP = new Set(['of', 'the', 'to', 'no', 'in', 'on', 'for', 'and', 'or', 'by', 'at', 'is']);
const words = (s: string): Set<string> =>
  new Set(
    s
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length > 1 && !STOP.has(w)),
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
 * Source fields that could feed a target field, best first, for a target nobody has mapped yet. Ranked by shared
 * words in names and descriptions, then by type family and length fit. A field that shares no word with the target
 * is never offered. A field already used by another mapping is still offered, and says so.
 */
export function candidateSources(project: Project, structureId: string, fieldId: string, limit = 5): SourceCandidate[] {
  const structure = project.targetDefinition?.structures.find((s) => s.id === structureId);
  const target = structure?.fields.find((f) => f.id === fieldId);
  if (!structure || !target) return [];
  const targetName = target.technicalName ?? target.displayName;
  const targetText = `${target.displayName} ${target.description ?? ''}`;
  const usedBy = new Map<string, string[]>();
  for (const m of project.mappingDefinition.mappings) {
    const st = project.targetDefinition?.structures.find((s) => s.id === m.targetStructureId);
    const tf = st?.fields.find((f) => f.id === m.targetFieldId);
    if ((m.targetStructureId === structureId && m.targetFieldId === fieldId) || !tf) continue;
    for (const r of m.sourceReferences) usedBy.set(r.fieldId, [...(usedBy.get(r.fieldId) ?? []), tf.displayName]);
  }
  const out: SourceCandidate[] = [];
  for (const ds of project.sourceDefinitions.flatMap((s) => s.datasets)) {
    for (const f of ds.fields) {
      const name = f.technicalName ?? f.displayName;
      const sharedName = overlap(name, targetName);
      const sharedText = overlap(`${f.displayName} ${f.description ?? ''}`, targetText);
      if (sharedName === 0 && sharedText === 0) continue;
      const reasons: string[] = [];
      let score = 0.3 * sharedName + 0.4 * sharedText;
      if (sharedText > 0) reasons.push('The description shares words with the target field.');
      if (sharedName > 0) reasons.push('The name shares words with the target field.');
      if (f.datatype === 'unknown' || target.datatype === 'unknown' || family(f.datatype) === family(target.datatype)) {
        score += 0.15;
      } else reasons.push(`Types differ (${f.datatype} to ${target.datatype}).`);
      if (f.length !== undefined && target.length !== undefined) {
        if (f.length <= target.length) {
          score += 0.15;
          reasons.push('Length fits.');
        } else reasons.push(`Longer than the target (${f.length} to ${target.length}).`);
      } else score += 0.05;
      const used = usedBy.get(f.id);
      if (used) reasons.push(`Already used for ${used.join(', ')}.`);
      out.push({
        datasetId: ds.id,
        datasetName: ds.name,
        fieldId: f.id,
        fieldName: name,
        ...(f.description ? { description: f.description } : {}),
        score: Math.min(1, Math.round(score * 100) / 100),
        reasons,
      });
    }
  }
  return out.sort((a, b) => b.score - a.score || a.datasetName.localeCompare(b.datasetName) || a.fieldName.localeCompare(b.fieldName)).slice(0, limit);
}
