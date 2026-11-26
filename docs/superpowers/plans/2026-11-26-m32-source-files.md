# M32 Source Files Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (inline, TDD). Steps use checkbox syntax.

**Goal:** After the Map, the user uploads extracts (csv or xlsx). Each file is matched to a structure-built table by name, attached by column name (not order), and a report says what matched, what is missing and what is extra. No second table is ever created for a file whose name matches a structure-built table.

**Architecture:** Pure alignment function in `studio-model` (`attach.ts`), a new reducer event `filesAttached` (the old `rowsAttached`, used when reopening a saved project, stays unchanged), and a Source files screen section that routes files: matched go to `filesAttached`, files that match nothing keep the old data-first path (`sourceAdded`) unless the user assigns them to a table.

**Tech Stack:** TypeScript, zod, React 18 with Fluent UI, vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-11-25-map-and-source-files-design.md` (Part B).

## Global Constraints

- Generic: no SAP or business-object names in logic. The file-name rule is the existing `datasetNameFromFile`.
- Attach by column name: technical name first, then display name, case, spaces and underscores ignored. Order never matters.
- Missing columns warn and give null cells; extra columns are ignored and listed; a file with no matching column at all is refused. Nothing is dropped silently.
- Rows stay local. Nothing here sends data anywhere.
- Rows are aligned to the structure's field ids, so existing mappings keep working.
- Commits: conventional, scope `sources`, end with the Co-Authored-By line from the session. Add named paths only (never a directory; untracked `* 2.*` iCloud duplicates exist).

## Review Focus

- Two file columns that match the same field (first wins, the second is listed as extra).
- A file named like a structure table never creates a second dataset.
- A file named like no table: reported, nothing attached, can be assigned by hand.
- Header case, spaces, underscores and display-name headers.
- Attaching again replaces the earlier rows of that table only.
- Rebuilding the structure-built tables keeps the attached rows of tables that remain.

---

### Task 1: Reorder the stages (done, commit 6d763c4)

Map before Source files, label "Source files", neutral status until mapped. Tests `M32-01` to `M32-03`.

### Task 2: Align a file to a table by column name

**Files:** Create `packages/studio-model/src/attach.ts`; modify `packages/studio-model/src/index.ts`. Test: `tests/milestones/m32-source-files/m32-source-files.test.ts`.

**Interfaces:** Produces
`alignToDataset(dataset: SourceDataset, incoming: { fields: { id: string; displayName: string; technicalName?: string }[]; rows: SourceValue[][] }, overrides?: Record<string, string>): { ok: true; rows: SourceValue[][]; report: AttachReport } | { ok: false; report: AttachReport }`
and `AttachReport = { matched: { field: string; column: string }[]; missing: string[]; extra: string[] }` (names, not ids). `overrides` maps an incoming field id to a target field id.

- [ ] **Step 1: Failing tests** `M32-04` reversed column order gives rows in the structure's order; `M32-05` display-name headers and "Company Code" vs `COMPANY_CODE` match; `M32-06` a missing column gives null cells and is listed in `missing`; `M32-07` an extra column is listed in `extra` and not in the rows; `M32-08` no column matching refuses (`ok: false`); `M32-09` two columns for one field: first wins, second is extra; `M32-10` an override assigns a column to a field by hand.
- [ ] **Step 2: Run** `npx vitest run tests/milestones/m32-source-files` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS; `npm test`, typecheck, lint.
- [ ] **Step 5: Commit** `feat(sources): align a file to a table by column name (M32)`.

### Task 3: Attach event and file-to-table matching

**Files:** Modify `packages/studio-model/src/state.ts`, `attach.ts`. Test: same file.

**Interfaces:** Consumes `alignToDataset`, `datasetNameFromFile` (via the incoming dataset name). Produces `matchTables(state: StudioState, imported: ImportedSource): { incomingId: string; incomingName: string; datasetId?: string }[]` (case-insensitive name match, structure-built tables first), and event `{ type: 'filesAttached'; imported: ImportedSource; assignments?: Record<string, string>; overrides?: Record<string, string>; at: string }`. Per incoming dataset the target is `assignments[incomingId]` or the name match; it sets `state.data[target]` with the structure's field ids, and adds diagnostics `ATTACH_NO_TABLE` (warning), `ATTACH_NO_MATCH` (error, nothing attached), `ATTACH_MISSING_COLUMNS` and `ATTACH_EXTRA_COLUMNS` (warning) under the incoming source id. It never adds a source or dataset.

- [ ] **Step 1: Failing tests** `M32-11` a file named `S4H_ANLA_20261105` attaches to dataset `ANLA` and the dataset count stays the same; `M32-12` a file matching no table attaches nothing and adds `ATTACH_NO_TABLE`; `M32-13` an assignment attaches it to the chosen table; `M32-14` attaching again replaces the rows of that table only; `M32-15` `runStale` is set when a run exists; `M32-16` rebuilding the structure (`structureApplied` with a table that stays) keeps its attached rows.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.** For M32-16, `structureImport` keeps `data` of dataset ids that remain.
- [ ] **Step 4: Run** — PASS; `npm test`, typecheck, lint.
- [ ] **Step 5: Commit** `feat(sources): attach files to structure-built tables by name (M32)`.

### Task 4: Source files screen

**Files:** Modify `apps/mapping-studio/src/stages/SourcesStage.tsx`. Test: new `apps/mapping-studio/e2e/source-files.spec.ts`.

**Interfaces:** Test ids `files-table` (one row per table: received or missing, rows count), `files-report-<table>` (matched, missing, extra), `files-unmatched` (files that matched no table, each with a table select `assign-<n>`), `files-drop`.

- [ ] **Step 1: Failing e2e:** (a) with structure-built tables, a csv with reordered headers marks the table received and shows the report; (b) a csv with an extra and a missing column shows both in the report; (c) a file for no table is listed in `files-unmatched` and assigning it attaches it; (d) a file for a structure table adds no second dataset.
- [ ] **Step 2: Run** `npx playwright test source-files --project chromium` — FAIL.
- [ ] **Step 3: Implement.** Files matching at least one table use `filesAttached`; files matching none use the existing path.
- [ ] **Step 4: Run** the e2e file, then `npm run typecheck && npm run lint && npm test`.
- [ ] **Step 5: Commit** `feat(sources): Source files screen with match report (M32)`.

### Task 5: Close

README in `tests/milestones/m32-source-files/`, `docs/MILESTONES.md`, repo `CLAUDE.md` line; full `npm test`, typecheck, lint, e2e; fresh opus review of the branch; one fix pass.

Commit `docs(sources): close M32`.
