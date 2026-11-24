# SPEC-038 Prompt Repo and CLI Bridge

Design: `docs/superpowers/specs/2026-11-24-target-first-mapping-design.md`. Milestone M19.

## Objective
Let the app ask Claude CLI (web research allowed) for help on fixed process steps, with structure-only payloads, a visible preview, schema-checked answers and guided retries. The app must work unchanged when the bridge is off.

## Inputs
- A job id and a job input (JSON). First job: `find-source-tables` (target structure and scope).
- A prompt file per job in `prompts/<job-id>.md`, with `{{payload}}` and `{{outputSchema}}` placeholders.

## Outputs
- Preview: the exact payload and the rendered prompt that would be sent.
- Run result: `ok` or `needs-review`, the validated output, issues, attempts, and the payload that was sent.

## Packages
- `packages/ai-harness`: pure TypeScript, no Node types. Job registry (zod schemas), payload builder with allow-list and data guard, prompt renderer, guided run loop (retry on mechanical failures, runner injected).
- `apps/cli-bridge`: Node. Local HTTP server on `127.0.0.1` and the Claude CLI runner. Fixed job ids only.
- `prompts/`: one versioned prompt per job.

## Functional Requirements
1. Fixed job registry. Unknown job ids are refused (404). No arbitrary command or prompt is accepted from the caller.
2. Payload is built from the job input only after it passes the job's strict input schema. Unknown keys are refused.
3. Data guard: keys named like row data (`rows`, `values`, `samples`, `sampleValues`, `data`, `records`) anywhere in the input are refused, even if the schema allowed them.
4. Preview endpoint returns the payload and rendered prompt without calling Claude.
5. Run: build payload, render prompt, call runner, parse JSON (plain or fenced), validate against the output schema, run the job's mechanical checks. On failure, retry up to `maxRetries` (default 2) with the failures appended to the prompt, then return `needs-review` with the issues. Never throw away the last output.
6. The server binds `127.0.0.1` only, refuses requests whose Host is not a loopback name, and allows CORS only from `http://127.0.0.1:5173` and `http://localhost:5173`. Body limit 1 MB.
7. Claude CLI runner uses `claude -p --output-format json`, no shell, the prompt on stdin, tools limited to `WebSearch` and `WebFetch`, and a timeout.
8. `GET /health` reports the bridge is up and the job ids, so the app can tell the bridge is on.

## Acceptance Criteria
- AC-1 A valid `find-source-tables` input previews with a payload that contains only structure.
- AC-2 Input with a data-like key, or an unknown key, is refused with a clear message.
- AC-3 A fake runner returning valid output gives `ok` on attempt 1.
- AC-4 Invalid JSON, schema failure or a failed check retries with feedback, then `needs-review` after the limit with the issues.
- AC-5 Unknown job id gives 404. Foreign Host or Origin is refused.
- AC-6 The bridge never runs a command taken from the request.
- AC-7 Root `npm test` and `npm run typecheck` pass without the bridge running and without Claude installed.

## Out of scope
Propose-mapping job (M22), structure import (M21), UI (later milestones), memory (M24).

Tests: `tests/milestones/m19-cli-bridge/`.
