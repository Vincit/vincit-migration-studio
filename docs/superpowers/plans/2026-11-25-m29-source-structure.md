# M29 Source Structure Step Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A "Source structure" step where the user uploads the structures of the tables the finalized suggestions need (any system, .xlsx or .csv), with columns recognised by alias, and sees which tables are received and which are missing.

**Architecture:** Extend the M21 dictionary import in `packages/file-import` (aliases, description, user-facing length, an xlsx and csv grid reader), add a pure `structureStatus` in `studio-model`, add the stage `structure` between `tables` and `sources`, and build `StructureStage.tsx` on `state.dictionary`. The Sources step stays for data files in this milestone.

**Tech Stack:** TypeScript, zod, React 18 with Fluent UI, vitest, Playwright.

**Spec:** `specs/047-source-suggestions-flow.md` (section "Step 3 Source structure (M29)", AC-6).

## Global Constraints

- No SAP, ECC or business-object names in engine logic. Names such as `TABNAME` or `DDTEXT` appear only in the alias list and the existing defaults.
- Required columns: Table and Field. Everything else optional and stored when present.
- A field name starting with `.` (for example `.INCLUDE`) is skipped, as today.
- The user-facing length (`userLength` column) wins over the internal one (`length` column) when both exist.
- Old behavior of `importFieldDictionary(text, options)` and `readDictionaryFile` must not change for existing callers and tests.
- Stage key `structure`; label `Source structure`; saved projects load unchanged (nothing new is saved in the project except through the existing `dictionaryLoaded` event).
- Commits: conventional, scope `structure`, end with the Co-Authored-By line from the session. Never `git add` untracked files by pattern; add named paths only.

## Review Focus

- A header with both an internal and a user-facing length uses the user-facing one; with only the internal one, that is used.
- Headers with different case, spaces or a title row above the header (xlsx).
- An xlsx whose first sheet is not the structure (use the first sheet that has a Table and a Field column).
- A table in the file that the suggestions do not need is kept but not counted as received.
- A table needed in different case (`anla` vs `ANLA`) counts as received.
- A file with no Table or Field column is refused with the names of the columns it found.

---

### Task 1: Dictionary aliases, description and user-facing length

**Files:**
- Modify: `packages/file-import/src/dictionary.ts`, `packages/file-import/src/index.ts`
- Test: `tests/milestones/m29-source-structure/m29-source-structure.test.ts`

**Interfaces:**
- Produces:
  - `DictionaryEntry` gains `description?: string`, `decimals?: number`, `typeName?: string`.
  - `DictionaryColumns` gains `description`, `decimals`, `typeName`, `userLength` (defaults `DDTEXT`, `DECIMALS`, `DATATYPE`, `LENG`).
  - `DICTIONARY_ALIASES: Record<keyof DictionaryColumns, readonly string[]>`
  - `detectDictionaryColumns(headers: readonly string[]): { columns: Partial<DictionaryColumns>; missing: ('table' | 'field')[] }`
  - `importFieldDictionaryRows(rows: readonly (readonly (string | null)[])[], options?: { columns?: Partial<DictionaryColumns> }): Result<ImportedDictionary>` — first row is the header; columns come from defaults, then detection, then `options.columns`.
  - `importFieldDictionary(text, options)` keeps its signature and calls the rows function.

- [ ] **Step 1: Failing tests** (names and assertions):
  - `M29-01 aliases are found`: headers `['Table Name','Column','Text','Data Type','Length','Decimals','Key']` give `columns` equal to `{ table: 'Table Name', field: 'Column', description: 'Text', typeName: 'Data Type', userLength: 'Length', decimals: 'Decimals', key: 'Key' }` and `missing` `[]`.
  - `M29-02 the richer file`: rows with header `TABNAME,FIELDNAME,POSITION,KEYFLAG,CHECKTABLE,INTLEN,DATATYPE,LENG,DECIMALS,DDTEXT` and one row `ANLA,ANLN1,0003,X,ANLH,000024,CHAR,000012,000000,Main Asset Number` give an entry with `description: 'Main Asset Number'`, `length: 12`, `decimals: 0`, `typeName: 'CHAR'`, `isKey: true`, `checkTable: 'ANLH'`.
  - `M29-03 internal length only`: the same without LENG, DDTEXT, DATATYPE gives `length: 24` and no `description`.
  - `M29-04 includes and blanks are skipped`: a `.INCLUDE` row and an empty row add no entry.
  - `M29-05 only Table and Field`: header `Table,Field`, one row, gives one entry with just those.
  - `M29-06 no Table column`: header `Foo,Bar` is an error with code `DICT_COLUMN_MISSING`.
  - `M29-07 old text import unchanged`: `importFieldDictionary` on a TABNAME/FIELDNAME/INTLEN csv text still returns the same `length` as before.
- [ ] **Step 2: Run** `npx vitest run tests/milestones/m29-source-structure` — expect FAIL (missing exports).
- [ ] **Step 3: Implement** the signatures above in `dictionary.ts`; move the row loop of `importFieldDictionary` into `importFieldDictionaryRows`; alias matching is case-insensitive on trimmed header text, first alias present wins; export from `index.ts`.
- [ ] **Step 4: Run** the same command, then `npm test` and `npm run typecheck` — all pass.
- [ ] **Step 5: Commit** `feat(structure): dictionary aliases, description and user-facing length (M29)`.

### Task 2: Reading a structure file from bytes

**Files:**
- Create: `packages/file-import/src/dictionary-grid.ts`
- Modify: `packages/file-import/src/index.ts`
- Test: same milestone test file

**Interfaces:**
- Consumes: `importXlsx(bytes, { fileName, headerRow? })` and `parseCsvText(text, delimiter)` from this package.
- Produces: `dictionaryGridFromBytes(fileName: string, bytes: Uint8Array): Result<{ rows: string[][]; sheet?: string }>` — for `.csv` parse as text; for `.xlsx` take the first sheet that has a row (in the first 5 rows) containing a header recognised as Table and one recognised as Field (via `detectDictionaryColumns`), and return that header row and the rows below it. Other extensions give an error naming the supported types.

- [ ] **Step 1: Failing tests:** `M29-08` build a small xlsx in the test with the repo's workbook writer used elsewhere in tests (find it with `grep -rn "writeXlsx\|buildXlsx" packages tests`), with a title row above the header and a second sheet; assert the structure sheet is chosen and the header row is first. `M29-09` a csv gives the same rows. `M29-10` an xlsx with no Table/Field header returns an error whose message lists the headers it saw. `M29-11` `.txt` is refused naming `.xlsx` and `.csv`.
- [ ] **Step 2: Run** — expect FAIL.
- [ ] **Step 3: Implement** `dictionaryGridFromBytes`.
- [ ] **Step 4: Run** — PASS, then `npm test`.
- [ ] **Step 5: Commit** `feat(structure): read a structure file from xlsx or csv (M29)`.

### Task 3: Structure status and the stage

**Files:**
- Create: `packages/studio-model/src/structure.ts`
- Modify: `packages/studio-model/src/index.ts`, `packages/studio-model/src/readiness.ts` (STAGES, STAGE_LABELS, status), `apps/mapping-studio/src/shell/Shell.tsx` (render), `apps/mapping-studio/e2e/tables-stage.spec.ts` (stage list)
- Test: milestone test file

**Interfaces:**
- Consumes: `TablePlan`, `FieldDictionary`, `Proposal.finalizedAt`.
- Produces: `structureStatus(plan: TablePlan | undefined, dictionary: FieldDictionary | undefined): { needed: string[]; received: string[]; missing: string[] }` — names compared case-insensitively, `needed` in plan order, `received` and `missing` partition `needed`. `STAGES` becomes `['target','tables','structure','sources','map','test','ready']`; `STAGE_LABELS.structure = 'Source structure'`; `stageStatuses(...).structure`: not finalized `{ state: 'notStarted', summary: 'Finalize the suggestions first' }`; finalized and none received `{ state: 'attention', summary: 'Received 0 of N tables' }`; some `{ state: 'attention', summary: 'Received X of N tables' }`; all `{ state: 'complete', summary: 'N tables received' }`.

- [ ] **Step 1: Failing tests:** `M29-12` partition and case (`anla` in the file, `ANLA` needed, received). `M29-13` a table in the file that is not needed is in neither list. `M29-14` the four statuses above, using the M28 test's `withProposal` style setup. `M29-15` `STAGES` order and label.
- [ ] **Step 2: Run** — expect FAIL.
- [ ] **Step 3: Implement** `structure.ts`, the readiness changes, and `Shell.tsx` rendering `<StructureStage />` for `stage === 'structure'` (a placeholder component returning a Section titled "Source structure" until Task 4). Update the e2e stage-list expectation to seven labels (`'3. Source structure'`, `'4. Sources'`, and so on).
- [ ] **Step 4: Run** `npm test`, `npm run typecheck`, `npm run lint` — pass.
- [ ] **Step 5: Commit** `feat(structure): structure status and the Source structure stage (M29)`.

### Task 4: The Source structure screen

**Files:**
- Create: `apps/mapping-studio/src/stages/StructureStage.tsx`
- Modify: `apps/mapping-studio/src/lib/files.ts` (reader), `apps/mapping-studio/src/shell/Shell.tsx`
- Test: `apps/mapping-studio/e2e/structure-stage.spec.ts`

**Interfaces:**
- Consumes: `structureStatus`, `dictionaryGridFromBytes`, `detectDictionaryColumns`, `importFieldDictionaryRows`, `tablePlanWorkbook`, `downloadFile`, `FileButton`, event `{ type: 'dictionaryLoaded'; dictionary; diagnostics }`.
- Produces: `readStructureFile(file: File, columns?: Partial<DictionaryColumns>): Promise<{ dictionary: FieldDictionary; diagnostics: Diagnostic[]; headers: string[]; columns: Partial<DictionaryColumns> } | { error: string }>` in `lib/files.ts`. Test ids: `structure-download-list`, `structure-upload-input`, `structure-status`, `structure-missing`, `structure-columns` (the detected mapping), `structure-column-<role>` (one Select per role), `structure-needs-suggestions`.

- [ ] **Step 1: Failing e2e tests:** (a) without finalized suggestions the page shows `structure-needs-suggestions` with a button to Source suggestions. (b) After finalizing suggestions from the M28 fixture (CEPC, CEPC_BUKRS), uploading a csv with header `TABNAME,FIELDNAME,DDTEXT,LENG` and rows for CEPC only shows `structure-status` "Received 1 of 2 tables" and `structure-missing` containing `CEPC_BUKRS`; the stage summary reads "Received 1 of 2 tables". (c) `structure-columns` shows Table = TABNAME, Description = DDTEXT, Length = LENG; changing the Description Select to "(none)" re-imports without descriptions. (d) A csv with header `Foo,Bar` shows an error message naming `Foo, Bar`. (e) `structure-download-list` downloads `Needed_Tables.xlsx`.
- [ ] **Step 2: Run** `npx playwright test structure-stage --project chromium` from `apps/mapping-studio` — expect FAIL.
- [ ] **Step 3: Implement** the screen per spec: needed tables (from `state.tablePlan`), download, upload, status, missing list, detected-columns panel with one Select per role. Copy: "Provide the structure (table, field, and if you have it description, type, length) of the tables above. Mapping works from structure alone, so no data is needed yet." After a successful import send `dictionaryLoaded`.
- [ ] **Step 4: Run** the e2e file, then `npm run typecheck && npm run lint && npm test`.
- [ ] **Step 5: Commit** `feat(structure): Source structure screen with upload, status and column check (M29)`.

### Task 5: Saved column templates, Sources link, close

**Files:**
- Create: `apps/mapping-studio/src/lib/column-templates.ts`
- Modify: `apps/mapping-studio/src/stages/StructureStage.tsx`, `apps/mapping-studio/src/stages/SourcesStage.tsx` (hint text), `docs/MILESTONES.md`, repo `CLAUDE.md` current state, `tests/milestones/m29-source-structure/README.md` (create)
- Test: milestone test file and `structure-stage.spec.ts`

**Interfaces:**
- Produces in `column-templates.ts`: `type ColumnTemplate = { name: string; columns: Partial<DictionaryColumns> }`; `loadTemplates(): ColumnTemplate[]`; `saveTemplate(t: ColumnTemplate): void`; `matchTemplate(headers: readonly string[], templates: readonly ColumnTemplate[]): ColumnTemplate | undefined` (the first template whose table and field columns are both among the headers, case-insensitive). Storage is `localStorage` under `mms.columnTemplates`, wrapped in try/catch; failure returns `[]` and the app still works.

- [ ] **Step 1: Failing tests:** `M29-16` `matchTemplate` picks a template by headers and ignores case; returns `undefined` when none fit. e2e: after correcting the column mapping and pressing "Save column template" with a name, uploading the next file with the same headers shows "Template applied: <name>".
- [ ] **Step 2: Run** — expect FAIL.
- [ ] **Step 3: Implement**; reword the Sources hint to say field dictionaries now go in Source structure (keep the Sources upload working).
- [ ] **Step 4: Run** `npm test`, `npm run typecheck`, `npm run lint`, `npm run e2e`.
- [ ] **Step 5:** README with AC-6 to test mapping; M29 row to done; `CLAUDE.md` current state line. Commit `docs(structure): close M29`.
