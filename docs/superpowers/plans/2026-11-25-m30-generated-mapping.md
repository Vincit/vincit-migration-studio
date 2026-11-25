# M30 Generated Mapping Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** From the finalized suggestions and the uploaded source structures, build source datasets without rows, score the suggestions against them, apply the confident ones as "needs review" mappings, and let Claude (structure only) fix the near-misses, so the Map step opens pre-filled and works without data.

**Architecture:** Reuse M22: `scoreProposal` (green, yellow, red from evidence), `applyProposal` (direct proposals become `needsReview` mappings), and the existing `propose-mapping` bridge job and prompt. New pieces: `sourceFromDictionary` (datasets with no rows), a `mappingGenerated` reducer event, gap detection and merge, and a Generate mapping panel in the Source structure stage. No bridge or prompt change.

**Tech Stack:** TypeScript, zod, React 18 with Fluent UI, vitest, Playwright.

**Spec:** `specs/047-source-suggestions-flow.md` (section "Step 4 Generated mapping (M30)", AC-7, AC-8).

## Global Constraints

- Generic: no SAP, ECC or business-object names in new logic. AC-7: a second business object goes through the same code with no change.
- User edits win: a row with `edited: true` is never replaced by Claude's gap answer.
- Claude receives structure only, never rows (existing `buildPayload` guard). Gap requests reuse `ProposeRequest`.
- Rules run first and need no Claude. Claude is only for gaps, behind the existing "what will be sent" preview.
- Datasets built from structure have deterministic ids `ds-struct-<slug>` and fields `f-struct-<slug>-<n>`; they live in one source `src-source-structure`, so applying again replaces them and never collides with data files.
- Mappings created here are `needsReview`; nothing is marked approved.
- Commits: conventional, scope `mapping`, end with the Co-Authored-By line from the session. Add named paths only, never `git add` a directory glob that could pick up untracked `* 2.*` iCloud duplicates.

## Review Focus

- A suggestion whose table is received but whose field is not in it is a gap; a suggestion whose table is not received is not (stays "structure missing").
- Re-generating after a structure change keeps mappings the user already edited and never overwrites an existing mapping.
- Table and field names that differ only in case between suggestion and structure.
- A table with no fields, or a field name used twice in one table.
- Claude's gap answer names a field that is not in the structure: it must not be applied.
- Generating with nothing received, or with a proposal that is not finalized, does nothing and says why.

---

### Task 1: Source datasets from structure

**Files:**
- Create: `packages/file-import/src/structure-source.ts`
- Modify: `packages/file-import/src/index.ts`, `packages/file-import/src/dictionary.ts` (carry `description` into `applyFieldDictionary`)
- Test: `tests/milestones/m30-generated-mapping/m30-generated-mapping.test.ts`

**Interfaces:**
- Produces: `sourceFromDictionary(dictionary: FieldDictionary, tables?: readonly string[]): ImportedSource` — one dataset per table (all tables when `tables` is omitted; names matched case-insensitively), fields in `position` order, each with `displayName` and `technicalName` = field, `description`, `datatype`, `nativeType`, `length`, `isKey`, `nullable`, `reference`; `rows` is `[]`; source id `src-source-structure`, name `Source structure`, type `xlsx`, location `{ kind: 'localFile', path: 'source-structure' }`; dataset id `ds-struct-<slug(table)>`, field id `f-struct-<slug(table)>-<n>`. Tables with no entries are left out.

- [ ] **Step 1: Failing tests:** `M30-01` two tables, fields come in position order with descriptions, key flag and length; `rows` empty; ids as above. `M30-02` `tables: ['anla']` limits to that table, case-insensitive. `M30-03` a table listed but absent from the dictionary gives no dataset. `M30-04` two fields with the same name in one table stay as two fields with distinct ids.
- [ ] **Step 2: Run** `npx vitest run tests/milestones/m30-generated-mapping` — expect FAIL.
- [ ] **Step 3: Implement** with `SourceDefinitionSchema.parse` at the end.
- [ ] **Step 4: Run** the same command, `npm test`, `npm run typecheck`.
- [ ] **Step 5: Commit** `feat(mapping): source datasets from structure, no rows (M30)`.

### Task 2: Apply structure and generate mapping

**Files:**
- Modify: `packages/studio-model/src/state.ts` (event and reducer case), `packages/studio-model/src/index.ts` only if a new file
- Create: `packages/studio-model/src/generate.ts`
- Test: milestone test file

**Interfaces:**
- Consumes: `sourceFromDictionary`, `structureStatus`, `scoreProposal`, event `sourceAdded` and `proposalApplied`.
- Produces: event `{ type: 'mappingGenerated'; at: string }`; `generationSummary(state: StudioState): { ready: boolean; reason?: string; received: number; needed: number; counts: { green: number; yellow: number; red: number; na: number; mapped: number }; gaps: number; missingTables: string[] }` in `generate.ts`. The reducer case does nothing (returns the same `state`) unless the suggestions are finalized and at least one needed table is received; otherwise it adds the source from the received needed tables only, then applies the green and yellow direct proposals as `needsReview` mappings, never overwriting an existing mapping.

- [ ] **Step 1: Failing tests:** `M30-05` not finalized: state unchanged and `generationSummary(...).reason` says "Finalize the suggestions first". `M30-06` finalized with nothing received: unchanged, reason "No structure received yet". `M30-07` finalized with a structure for one of two tables: a source `src-source-structure` with one dataset exists, mappings exist only for fields that resolve there, each `status: 'needsReview'`, and the other table is in `missingTables`. `M30-08` running the event twice leaves the same mapping count (no duplicates). `M30-09` an existing user mapping on a target field is not changed. `M30-10` case: suggestion `anla.anln1` and structure `ANLA/ANLN1` resolve to a mapping.
- [ ] **Step 2: Run** — expect FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the milestone file, `npm test`, `npm run typecheck`, `npm run lint`.
- [ ] **Step 5: Commit** `feat(mapping): generate mapping from suggestions and structure (M30)`.

### Task 3: Gaps and Claude's answers

**Files:**
- Modify: `packages/studio-model/src/generate.ts`, `packages/studio-model/src/state.ts`
- Test: milestone test file

**Interfaces:**
- Consumes: `buildProposeRequest` shape (`ProposeRequest`), `proposalFromClaude`.
- Produces: `suggestionGaps(state: StudioState): ProposalItem[]` — unedited items of kind `direct` or `combine` with at least one source whose table is received but whose field is not in the structure; `buildGapRequest(state: StudioState, args: { entity: string; system: string }): ProposeRequest | undefined` — only the gap target fields, and only the source tables those gaps name; event `{ type: 'gapsAnswered'; items: ProposalItem[]; at: string }` which replaces the sources of the matching gap rows with Claude's, keeps `edited` rows as they are, ignores any answer whose source field is not in the received structure, then re-runs the mapping generation for those rows.

- [ ] **Step 1: Failing tests:** `M30-11` a received table lacking the suggested field is a gap; a missing table is not; an edited row is not. `M30-12` the gap request holds only gap fields and the tables they name, and passes `buildPayload('propose-mapping', req).ok`. `M30-13` an answer with a real field is applied as a yellow `needsReview` mapping; an answer naming a field that is not in the structure is ignored; an edited row is never changed.
- [ ] **Step 2: Run** — expect FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** milestone file, `npm test`, typecheck, lint.
- [ ] **Step 5: Commit** `feat(mapping): gaps and Claude's answers for near-misses (M30)`.

### Task 4: Generate mapping panel

**Files:**
- Modify: `apps/mapping-studio/src/stages/StructureStage.tsx`
- Test: `apps/mapping-studio/e2e/structure-stage.spec.ts`

**Interfaces:**
- Consumes: `generationSummary`, `suggestionGaps`, `buildGapRequest`, events `mappingGenerated` and `gapsAnswered`, `previewProposeMapping` and `runProposeMapping` from `lib/bridge`, `mappingSheetWorkbook`.
- Produces: test ids `generate-mapping`, `generate-reason`, `generate-summary`, `generate-open-map`, `generate-download`, `gaps-preview`, `gaps-run`, `gaps-count`.

- [ ] **Step 1: Failing e2e:** (a) with nothing received the button is disabled and `generate-reason` says "No structure received yet". (b) After the finalized fixture (CEPC, CEPC_BUKRS suggestions) and a structure csv `TABNAME,FIELDNAME,DDTEXT\nCEPC,PRCTR,Profit center\nCEPC,DATAB,Valid from`, pressing Generate shows `generate-summary` with the mapped count (2), the stage summary of Map reads `2 of N fields mapped`, and `generate-open-map` opens the Map. (c) A structure that lacks `DATAB` shows `gaps-count` "1", `gaps-run` disabled with the bridge off and the reason shown. (d) `generate-download` downloads `Mapping_Sheet.xlsx`.
- [ ] **Step 2: Run** `npx playwright test structure-stage --project chromium` — expect FAIL.
- [ ] **Step 3: Implement** the panel under the status block of the stage. Gap fixing uses the existing preview-then-run gate and sends `gapsAnswered` with `proposalFromClaude(output, at).proposal.items`.
- [ ] **Step 4: Run** the e2e file, then `npm run typecheck && npm run lint && npm test`.
- [ ] **Step 5: Commit** `feat(mapping): Generate mapping panel in Source structure (M30)`.

### Task 5: A second business object, and close

**Files:**
- Modify: milestone test file, `docs/MILESTONES.md`, repo `CLAUDE.md` current-state line
- Create: `tests/milestones/m30-generated-mapping/README.md`

- [ ] **Step 1: Failing test `M30-14`:** a target "Business Partner" (sheets and fields with none of the asset or profit-center names), suggestions with tables `LFA1` and `KNA1`, structure rows for both, run the same events as for the first object, and assert mappings are generated with the same statuses. No production code may change to make it pass; if it fails, the failure is a genericity bug to fix at its cause.
- [ ] **Step 2: Run** — it should PASS once Tasks 1 to 3 are in; if it passes immediately, confirm it fails when the structure is removed (assert the "No structure received yet" path) so the test is shown to be able to fail.
- [ ] **Step 3:** README with AC-7 and AC-8 mapped to tests; M30 row to done; `CLAUDE.md` line.
- [ ] **Step 4: Run** `npm test`, `npm run typecheck`, `npm run lint`, `npm run e2e` — all pass.
- [ ] **Step 5: Commit** `docs(mapping): close M30`.
