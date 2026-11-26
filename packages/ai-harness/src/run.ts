import { z } from 'zod';
import { JOBS, type JobId } from './jobs.js';
import { buildPayload } from './payload.js';

/** The part of an AbortSignal the harness needs (this package has no DOM or Node types). */
export interface CancelSignal {
  readonly aborted: boolean;
  addEventListener(type: 'abort', listener: () => void, options?: { once?: boolean }): void;
  removeEventListener(type: 'abort', listener: () => void): void;
}

/** Calls the model. When `signal` aborts, the call is stopped and rejects. */
export type Runner = (prompt: string, signal?: CancelSignal) => Promise<string>;

export interface RunDeps {
  /** Calls the model. Injected: the Claude CLI in the bridge, a fake in tests. */
  readonly runner: Runner;
  /** Returns the prompt template for a job (the prompt repo). */
  readonly loadPrompt: (jobId: JobId) => string | Promise<string>;
  /** Extra attempts after the first. Default 2. */
  readonly maxRetries?: number;
  /** Aborts the run: the current call is stopped and no further attempt is made. */
  readonly signal?: CancelSignal;
}

export interface Preview {
  readonly ok: true;
  readonly payloadJson: string;
  readonly prompt: string;
}

export type RunResult =
  | { status: 'refused'; error: string }
  | {
      status: 'ok' | 'needs-review';
      output: unknown;
      issues: string[];
      attempts: number;
      payloadJson: string;
    };

export function renderPrompt(template: string, payloadJson: string, outputSchemaJson: string): string {
  return template.replace('{{payload}}', () => payloadJson).replace('{{outputSchema}}', () => outputSchemaJson);
}

function outputSchemaJson(jobId: JobId): string {
  return JSON.stringify(z.toJSONSchema(JOBS[jobId].output), null, 2);
}

/** Parses a model answer that is plain JSON or JSON inside a ``` fence. */
export function parseJsonAnswer(text: string): { ok: true; value: unknown } | { ok: false; error: string } {
  const trimmed = text.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(trimmed);
  const body = fenced?.[1]?.trim() ?? trimmed;
  try {
    return { ok: true, value: JSON.parse(body) };
  } catch {
    return { ok: false, error: 'The answer is not valid JSON.' };
  }
}

export async function previewJob(
  jobId: JobId,
  input: unknown,
  loadPrompt: RunDeps['loadPrompt'],
): Promise<Preview | { ok: false; error: string }> {
  const built = buildPayload(jobId, input);
  if (!built.ok) return built;
  const template = await loadPrompt(jobId);
  return { ok: true, payloadJson: built.json, prompt: renderPrompt(template, built.json, outputSchemaJson(jobId)) };
}

/** Guided run: build, call, validate, check, retry with feedback, never drop the last output. */
export async function runJob(jobId: JobId, input: unknown, deps: RunDeps): Promise<RunResult> {
  const built = buildPayload(jobId, input);
  if (!built.ok) return { status: 'refused', error: built.error };
  const job = JOBS[jobId];
  const template = await deps.loadPrompt(jobId);
  const base = renderPrompt(template, built.json, outputSchemaJson(jobId));
  const maxAttempts = 1 + (deps.maxRetries ?? 2);

  let prompt = base;
  let lastOutput: unknown = null;
  let issues: string[] = [];
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (deps.signal?.aborted) throw new Error('The run was cancelled.');
    const answer = await deps.runner(prompt, deps.signal);
    if (deps.signal?.aborted) throw new Error('The run was cancelled.');
    issues = [];
    const parsed = parseJsonAnswer(answer);
    if (!parsed.ok) {
      issues.push(parsed.error);
    } else {
      lastOutput = parsed.value;
      const valid = job.output.safeParse(parsed.value);
      if (!valid.success) {
        issues.push(...valid.error.issues.map((i) => `${i.path.join('.') || 'answer'}: ${i.message}`));
      } else {
        lastOutput = valid.data;
        issues.push(...job.checks(built.payload as never, valid.data));
      }
    }
    if (issues.length === 0) {
      return { status: 'ok', output: lastOutput, issues, attempts: attempt, payloadJson: built.json };
    }
    prompt = `${base}\n\nYour previous answer failed these checks. Fix them and answer with the full JSON again:\n${issues
      .map((i) => `- ${i}`)
      .join('\n')}`;
  }
  return { status: 'needs-review', output: lastOutput, issues, attempts: maxAttempts, payloadJson: built.json };
}
