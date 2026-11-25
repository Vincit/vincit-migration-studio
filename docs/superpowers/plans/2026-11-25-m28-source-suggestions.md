# M28 Source Suggestions Step Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Tables step becomes "Source suggestions": Ask Claude, edit inline, Download (Excel), Upload my corrections, Finalize and Reopen, with user edits never overwritten.

**Architecture:** The suggestions are the existing `Proposal` (SPEC-046). Add two optional fields to it, pure functions in a new `suggestions.ts`, four reducer events that also rebuild the table list, then reshape `TablesStage.tsx` around them. The stage key stays `tables` so saved projects load unchanged.

**Tech Stack:** TypeScript, zod, React 18 with Fluent UI, vitest, Playwright.

**Spec:** `specs/047-source-suggestions-flow.md` (section "Step 2 Source suggestions (M28)", AC-1 to AC-5).

## Global Constraints

- Stage key stays `'tables'`; only its label changes to `Source suggestions`.
- Old saved projects must load: new schema fields are optional.
- Buttons and copy say "suggestions"; no "Field List" or "table list" in button text.
- Claude requests never carry structure data (existing payload guard); nothing in this plan changes the job.
- No SAP or business-object names in the new model code.
- Commits: conventional, scope `suggestions`, end with the Co-Authored-By line from the session.
- Files without emoji, ASCII names.

## Review Focus

- Table and field typed in a different case than Claude's answer (`anla`/`anln1`) must not count as a change on upload.
- An upload row for a sheet and field the target does not have is ignored and reported, never added.
- Finalize with zero answered rows is refused.
- Edit, Ask again, and Upload do nothing to a finalized list until Reopen.
- Clearing both cells of a source removes that source; a field left with no sources becomes `kind: 'none'`.
- A suggestions sheet dropped on the old table-list reader is refused with a pointer, and a table list with repeated tables is merged, not repeated.

---

### Task 1: Suggestion model and events

**Files:**
- Modify: `packages/studio-model/src/proposal.ts` (schemas), `packages/studio-model/src/fill.ts:118` (`mergeProposal`), `packages/studio-model/src/state.ts` (events at ~107-110, reducer at ~460-472), `packages/studio-model/src/index.ts` (export)
- Create: `packages/studio-model/src/suggestions.ts`
- Test: `tests/milestones/m28-source-suggestions/m28-source-suggestions.test.ts`

**Interfaces:**
- Produces:
  - `ProposalItem.edited?: boolean`, `Proposal.finalizedAt?: string`
  - `editSuggestion(p: Proposal, sheet: string, field: string, sources: {table: string; field: string}[]): Proposal` (returns `p` unchanged when `p.finalizedAt` is set or the row does not exist)
  - `applyCorrections(existing: Proposal | undefined, uploaded: Proposal): { proposal: Proposal; changed: number; ignored: string[] }` (`ignored` holds `"sheet.field"` keys not in `existing`)
  - `isUnsure(i: ProposalItem): boolean` (not edited and confidence is not `'high'`)
  - `rebuildTablePlan(p: Proposal, plan: TablePlan | undefined, at: string): TablePlan` (descriptions kept from `plan`; status `'accepted'` iff `p.finalizedAt`)
  - Events: `{ type: 'suggestionEdited'; sheet: string; field: string; sources: {table: string; field: string}[]; at: string }`, `{ type: 'suggestionsCorrected'; uploaded: Proposal; at: string }`, `{ type: 'suggestionsFinalized'; at: string }`, `{ type: 'suggestionsReopened' }`

- [ ] **Step 1: Write failing tests** in the test file, using the m27 test's `TARGET` csv and helpers (`autoImportTarget`, `buildFillRequest`, `itemsFromFill`, `mergeProposal`, `reduce`, `createStudioState`). Cases, with exact assertions:
  - `edit marks the row edited and sets kind`: after `editSuggestion(p,'General','ANLN1',[{table:'ANLA',field:'ANLN1'}])` the item has `edited: true`, `kind: 'direct'`; with two sources `kind: 'combine'`; with `[]` `kind: 'none'` and `sources: []`.
  - `mergeProposal keeps edited rows`: merge answers for the same row afterwards; the edited item's `sources` are unchanged.
  - `applyCorrections ignores case-only differences`: uploaded `anla`/`anln1` against `ANLA`/`ANLN1` gives `changed: 0` and no `edited` tag.
  - `applyCorrections tags real changes and reports unknown rows`: one changed source gives `changed: 1`, tag `edited: true`; an uploaded `Nope.X` row gives `ignored: ['Nope.X']`.
  - `finalized list refuses edits`: after `suggestionsFinalized`, `suggestionEdited` leaves state equal (same reference).
  - `finalize refuses zero rows`: reducer state has no `proposal`; `suggestionsFinalized` leaves it undefined.
  - `finalize and reopen drive the table list status`: finalized gives `tablePlan.status === 'accepted'`, reopen gives `'proposed'` and no `finalizedAt`.
  - `table list follows edits`: after an edit to table `MARA`, `tablePlan.tables` contains `MARA` and no table that no row uses.
  - `old project files load`: a `Proposal` without the new fields passes `ProposalSchema.parse`.
- [ ] **Step 2: Run** `npx vitest run tests/milestones/m28-source-suggestions` — expect FAIL (functions and events missing).
- [ ] **Step 3: Implement.** Add the two optional schema fields. `mergeProposal` drops incoming items whose existing counterpart has `edited === true`, and carries `finalizedAt`. New `suggestions.ts` with the signatures above; table and field comparison is trimmed and case-insensitive. Reducer cases call the functions and then `rebuildTablePlan`; every case returns `state` itself when refused.
- [ ] **Step 4: Run** the same command — expect PASS. Then `npm run typecheck`.
- [ ] **Step 5: Commit** `feat(suggestions): edited rows, corrections, finalize and reopen (M28)`.

### Task 2: Table list reader refuses suggestions sheets and merges repeats

**Files:**
- Modify: `packages/studio-model/src/table-plan.ts` (`tablePlanFromRows`)
- Test: same milestone test file

**Interfaces:**
- Consumes: existing `tablePlanFromRows(rows, at): TablePlanReadResult`
- Produces: same signature; new behaviour only.

- [ ] **Step 1: Failing tests.** (a) Rows with keys `Sheet Name`, `Target Field`, `Table`, `Field` return `{ ok: false }` and the error contains `Upload my corrections`. (b) Three rows with `Table: 'ANLA'` and different `Fields to Extract` give one table whose `fieldsToExtract` is the union, with the first non-empty description. (c) Table names that differ only in case merge.
- [ ] **Step 2: Run** — expect FAIL.
- [ ] **Step 3: Implement** the guard first (detect `Sheet Name` and `Target Field` with `pick`), then merge by upper-cased table keeping first-seen order.
- [ ] **Step 4: Run** — expect PASS; run the whole `npm test` (existing table-plan tests must still pass).
- [ ] **Step 5: Commit** `fix(suggestions): table list upload merges repeated tables, refuses suggestions sheets (M28)`.

### Task 3: Readiness label and status

**Files:**
- Modify: `packages/studio-model/src/readiness.ts:9` (label) and the `tables` status block (~66-80)
- Modify: `apps/mapping-studio/e2e/tables-stage.spec.ts` (label expectation `'2. Tables'`)
- Test: milestone test file

**Interfaces:**
- Consumes: `Proposal.finalizedAt`
- Produces: `stageStatuses(...).tables`: with a finalized proposal `{ state: 'complete', summary: '<N> tables, finalized' }`; with an unfinalized proposal `{ state: 'attention', summary: '<N> rows answered, finalize the suggestions' }`; the existing plan-only branches stay for old projects.

- [ ] **Step 1: Failing tests** for the three statuses and the label `Source suggestions`.
- [ ] **Step 2: Run** — expect FAIL.
- [ ] **Step 3: Implement**; update the e2e expectation to `'2. Source suggestions'`.
- [ ] **Step 4: Run** `npm test` — PASS.
- [ ] **Step 5: Commit** `feat(suggestions): stage label and status follow finalize (M28)`.

### Task 4: Source suggestions screen

**Files:**
- Modify: `apps/mapping-studio/src/stages/TablesStage.tsx` (keep the existing uncommitted Preview-message change; include it in this commit)
- Create: `apps/mapping-studio/src/stages/SuggestionsTable.tsx`
- Test: `apps/mapping-studio/e2e/tables-stage.spec.ts`

**Interfaces:**
- Consumes: Task 1 events and `isUnsure`; `readMappingSheetFile(file, project, at)` from `../lib/files`; `mappingSheetWorkbook`, `downloadFile`, `MIME` as already used.
- Produces: `SuggestionsTable({ proposal, locked, onEdit })` where `onEdit(sheet: string, field: string, sources: {table: string; field: string}[]): void`. Test ids: `suggestions-ask`, `suggestions-ask-reason`, `suggestions-download`, `suggestions-upload`, `suggestions-table`, `suggestion-row-<sheet>.<field>`, `suggestion-edit-<sheet>.<field>`, `suggestion-add-source-<sheet>.<field>`, `suggestion-remove-source-<sheet>.<field>-<index>`, `suggestions-filter`, `suggestions-finalize`, `suggestions-reopen`.

- [ ] **Step 1: Failing e2e tests** (bridge route aborted as in the existing file; seed a proposal by uploading a filled suggestions sheet through `suggestions-upload`): (a) the page shows the copy "never sees your system or your data"; (b) Ask is disabled and `suggestions-ask-reason` reads "The Claude bridge is not running" when the bridge is off; (c) editing a row's table shows the tag `Edited by you`; (d) filter `Edited` shows only edited rows; (e) `suggestions-finalize` locks inputs and moves the status to Done; `suggestions-reopen` unlocks, and with an existing mapping a confirm dialog appears first; (f) the old "Upload table list" button no longer exists.
- [ ] **Step 2: Run** `npx playwright test tables-stage --project chromium` from `apps/mapping-studio` — expect FAIL.
- [ ] **Step 3: Implement.** Section order: Ask (with the "what will be sent" link and its disabled reason), Download and Upload my corrections side by side with one line of help each, the editable table with filter chips All, Edited, Unsure, then the footer with Finalize and Next. Upload calls `readMappingSheetFile`, sends `suggestionsCorrected`, and reports `changed` rows and any `ignored` ones in a MessageBar. Copy exactly as in the spec's Step 2 section. Remove the `UploadZone` for the table list and the Download JSON and Accept buttons; keep the Download of the derived list inside a collapsed "Tables needed" section.
- [ ] **Step 4: Run** the e2e file, then `npm run typecheck && npm run lint && npm test` — all pass.
- [ ] **Step 5: Commit** `feat(suggestions): Source suggestions screen with inline edit, corrections upload and finalize (M28)`.

### Task 5: Close the milestone

**Files:**
- Create: `tests/milestones/m28-source-suggestions/README.md`
- Modify: `docs/MILESTONES.md` (M28 row to ✅), `CLAUDE.md` Current State line in the repo root

- [ ] **Step 1:** README lists AC-1 to AC-5 with the test that covers each.
- [ ] **Step 2:** Run `npm test`, `npm run typecheck`, `npm run lint`, `npm run e2e`; all must pass.
- [ ] **Step 3: Commit** `docs(suggestions): close M28`.
