import { z } from 'zod';
import { JOBS, type JobId } from './jobs.js';

/** Key names that look like row data. Refused anywhere in an input, whatever the schema says. */
const DATA_KEYS = new Set([
  'rows',
  'row',
  'values',
  'value',
  'samples',
  'sample',
  'samplevalues',
  'data',
  'records',
  'record',
  'examples',
]);

export type PayloadResult =
  | { ok: true; payload: unknown; json: string; bytes: number }
  | { ok: false; error: string };

function findDataKey(value: unknown, path: string): string | undefined {
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const hit = findDataKey(value[i], `${path}[${i}]`);
      if (hit) return hit;
    }
  } else if (value !== null && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (DATA_KEYS.has(k.toLowerCase())) return `${path}.${k}`;
      const hit = findDataKey(v, `${path}.${k}`);
      if (hit) return hit;
    }
  }
  return undefined;
}

/**
 * The only way to build what is sent to Claude: strict schema (unknown keys refused),
 * then a guard against data-like keys. The result is exactly what the preview shows.
 */
export function buildPayload(jobId: JobId, input: unknown): PayloadResult {
  const hit = findDataKey(input, 'input');
  if (hit) return { ok: false, error: `Refused: "${hit}" looks like row data. Only structure may be sent.` };
  const parsed = JOBS[jobId].input.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: `Refused: ${z.prettifyError(parsed.error)}` };
  }
  const json = JSON.stringify(parsed.data, null, 2);
  return { ok: true, payload: parsed.data, json, bytes: json.length };
}
