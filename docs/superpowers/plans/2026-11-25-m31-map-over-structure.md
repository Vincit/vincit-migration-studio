# M31 Map Over Structure-Only Tables Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Map works well on source tables built from structure alone: loading or regenerating never relabels or silently drops mappings, pre-fill is optional and honest about confidence, unmapped targets offer candidate source fields, and the Map says which tables are waiting for structure or data.

**Architecture:** Fix the M30 review findings in `studio-model` (reducer, scoring, summary), then add a pure `candidateSources` function and small UI changes in the Source structure and Map stages. No bridge change.

**Tech Stack:** TypeScript, zod, React 18 with Fluent UI, vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-11-25-map-and-source-files-design.md` (Part A). M30 review findings are numbered as in that review.

## Global Constraints

- Generic: no SAP, ECC or business-object names in logic.
- Never drop or relabel a mapping silently. Any step that would remove mappings does nothing unless the user confirms.
- User edits and existing mappings are never overwritten.
- No data row reaches Claude.
- Commits: conventional, scope `map`, end with the Co-Authored-By line from the session. Add named paths only (untracked `* 2.*` iCloud duplicates must never be committed).

## Review Focus

- A structure uploaded after generating changes a table's fields (added, removed, reordered): mappings still point at the right fields, and removed ones are reported, not silently dropped.
- Pre-fill run twice, or after the user approved a mapping.
- A near-miss answer from Claude is never green.
- A suggestion for a table without structure is "waiting", not green and not red.
- Candidates for a target field with no similar source field: the list is empty and says so; with many tables the list stays short.
- Opening the Map with structure-built tables and no data: both views list every table and field; nothing blocks mapping.

---

### Task 1: Loading a structure never relabels structure-built tables (review #1)

**Files:** Modify `packages/studio-model/src/state.ts` (`dictionaryLoaded` case). Test: `tests/milestones/m30-generated-mapping/m30-generated-mapping.test.ts` (`M30-16`, already written).

**Interfaces:** Consumes `STRUCTURE_SOURCE_ID` from `@mms/file-import`. Produces: `dictionaryLoaded` leaves the source `src-source-structure` untouched (no column-order enrichment, no DICT diagnostics on it).

- [ ] **Step 1:** `M30-16` already exists and fails. Run `npx vitest run tests/milestones/m30-generated-mapping -t M30-16` — expect FAIL.
- [ ] **Step 2: Implement** skipping the structure source in the `sources.map` of `dictionaryLoaded`.
- [ ] **Step 3: Run** the same command — PASS; then `npm test`, `npm run typecheck`, `npm run lint`.
- [ ] **Step 4: Commit** `fix(map): a new structure never relabels the structure-built tables (M31)`.

### Task 2: Generating again never drops mappings silently (review #2)

**Files:** Modify `packages/studio-model/src/state.ts`. Test: `M30-17` (already written).

**Interfaces:** Produces `generationRemovals(state: StudioState): string[]` exported from `state.ts` (and the package index): the `Sheet.Field` of every mapping that rebuilding the structure source would remove (found by simulating `sourceAdded` for the received tables and comparing mappings); `[]` when generation is blocked. Event `{ type: 'mappingGenerated'; at: string; force?: boolean }`: without `force` it returns the same state when `generationRemovals(state)` is not empty.

- [ ] **Step 1:** Run `-t M30-17` — expect FAIL.
- [ ] **Step 2: Implement.**
- [ ] **Step 3: Run** — PASS; `npm test`, typecheck, lint.
- [ ] **Step 4: Commit** `fix(map): pre-fill refuses to drop mappings unless the user confirms (M31)`.

### Task 3: Honest confidence for pre-fill and near-misses (review #3, #4)

**Files:** Modify `packages/studio-model/src/proposal.ts` (`ProposalItemSchema` gets `viaGap?: boolean`; `scoreProposal` caps a `viaGap` row at yellow and adds the reason `Claude chose this as the closest match: <rationale>`), `packages/studio-model/src/generate.ts` (`asRow` sets `viaGap: true`; `generationSummary.counts` gains `awaitingStructure`; rows whose source table has no received structure count there and not in green, yellow or red), `packages/studio-model/src/persistence.ts` is unaffected because the proposal uses the same schema. Tests: `M30-18`, `M30-19` (already written).

**Interfaces:** Produces `GenerationSummary.counts.awaitingStructure: number`.

- [ ] **Step 1:** Run `-t "M30-18|M30-19"` — expect FAIL.
- [ ] **Step 2: Implement.**
- [ ] **Step 3: Run** — PASS; `npm test`, typecheck, lint.
- [ ] **Step 4: Commit** `fix(map): near-miss answers are at most yellow, waiting rows are counted apart (M31)`.

### Task 4: Candidates for unmapped targets

**Files:** Create `packages/studio-model/src/candidates.ts`; modify `packages/studio-model/src/index.ts`. Test: `tests/milestones/m31-map-over-structure/m31-map-over-structure.test.ts`.

**Interfaces:** Produces `candidateSources(project: Project, structureId: string, fieldId: string, limit?: number): { datasetId: string; datasetName: string; fieldId: string; fieldName: string; description?: string; score: number; reasons: string[] }[]` — source fields ranked by name and description word overlap with the target field, type family fit, and length fit, best first, at most `limit` (default 5), excluding fields with score 0. Reuses the overlap idea of `scoreProposal` (copy the small helper rather than exporting internals).

- [ ] **Step 1: Failing tests:** `M31-01` a target "Company Code" gets `BUKRS (Company Code)` first among three fields; `M31-02` no similar field gives `[]`; `M31-03` the limit holds across several tables; `M31-04` a field already used by another mapping is still offered (the user may reuse it) but flagged in `reasons` as "Already used for X".
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS; `npm test`, typecheck, lint.
- [ ] **Step 5: Commit** `feat(map): candidate source fields for a target field (M31)`.

### Task 5: Pre-fill panel, candidates in Map, waiting display

**Files:** Modify `apps/mapping-studio/src/stages/StructureStage.tsx`, `apps/mapping-studio/src/editor/MappingEditor.tsx` (a "Suggested sources" list), `apps/mapping-studio/src/stages/MapStage.tsx` (an information line). Test: `apps/mapping-studio/e2e/structure-stage.spec.ts`, new `apps/mapping-studio/e2e/map-over-structure.spec.ts`.

**Interfaces:** Consumes `generationRemovals`, `candidateSources`, `generationSummary`. Test ids: `generate-mapping` (label becomes "Pre-fill from suggestions"), `generate-removals` (warning listing what would be removed), `generate-confirm`, `candidate-<n>` (Suggested sources entries), `map-waiting` (line: tables without structure, tables without data), `gaps-run`.

- [ ] **Step 1: Failing e2e:** (a) pre-fill creates mappings; after loading a structure without a mapped field, `generate-removals` names the field and the mappings stay until `generate-confirm` is pressed. (b) After pre-fill, opening the Map shows every structure-built table in the mapping table and in the visual mapper (all fields present, no data warning blocks editing). (c) Opening the editor of an unmapped target shows `candidate-0` with the best field; picking it saves a mapping. (d) `map-waiting` lists a table without structure and says tables have no data yet. (e) The gap preview is cleared when the suggestions or structure change, so `gaps-run` is disabled again until a new preview; with nothing to send the preview button says why instead of doing nothing.
- [ ] **Step 2: Run** `npx playwright test structure-stage map-over-structure --project chromium` — FAIL.
- [ ] **Step 3: Implement.** Also: the near-miss success message only claims success when answers were applied (use `applyGapAnswers`), the source-system text is no longer hard-coded as "SAP ECC 6.0" (send `the source system` when none is known), and the duplicate import of `../lib/sheets` is merged.
- [ ] **Step 4: Run** the e2e files, then `npm run typecheck && npm run lint && npm test`.
- [ ] **Step 5: Commit** `feat(map): optional pre-fill with confirm, candidates and waiting info (M31)`.

### Task 6: Close

**Files:** Create `tests/milestones/m31-map-over-structure/README.md`; modify `docs/MILESTONES.md`, repo `CLAUDE.md` current-state line.

- [ ] **Step 1:** README mapping the design's Part A statements to tests.
- [ ] **Step 2:** Run `npm test`, `npm run typecheck`, `npm run lint`, `npm run e2e`; all pass.
- [ ] **Step 3: Commit** `docs(map): close M31`.
