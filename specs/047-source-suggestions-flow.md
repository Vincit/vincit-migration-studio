# SPEC-047 Source suggestions, source structure, generated mapping

Milestones M28 to M31. Builds on SPEC-045 (mapping sheet) and SPEC-046 (fill the Field List). Replaces the Tables and Sources steps.

## Objective
A simpler, generic path from target to a mapping that is ready to transform. Claude gives an independent opinion of the source tables and fields. The user corrects and finalizes it. The user then supplies the real source structures. The app builds the mapping from the finalized suggestions and the structures. This is a template for any business object and any source system; the asset sample is one instance.

## Flow
Target, Source suggestions, Source structure, Map, Test, Ready. The Sources step is removed; data files become optional and are added at Test. Mapping works from structure alone.

## Rules that never change
1. **Independence.** The suggestion job sees the target only. Uploaded structures never reach it.
2. **User edits win.** A row marked "Edited by you" is never overwritten by Claude or by the generator.
3. **Generic.** No SAP, ECC or business-object names in engine logic. System quirks live in optional presets, not in the engine.
4. **Privacy.** Claude receives structure only, never data (existing payload guard).
5. **Words.** Buttons and copy say "suggestions" and "structure". "Field List" and "table list" disappear from buttons.

## Step 2 Source suggestions (M28)
- Ask Claude fills the suggestions (SPEC-046 job). "Show what will be sent" is a small link. Ask again fills only rows not edited by the user. A disabled Ask button states why.
- Inline editing: change a table or field in a cell, add a row, remove a row. Edited rows are tagged "Edited by you". Filters: All, Edited, Unsure.
- **Download (Excel)** of the suggestions and **Upload my corrections** on the same screen. An upload replaces matching rows, keeps tags, and refuses a broken file. The old Upload table list input is removed.
- **Finalize suggestions** locks the list and builds the list of needed tables. **Reopen** is allowed; if a mapping already exists the user is warned it may change.
- Copy for the step:
  "Claude proposes which source tables and fields your target needs, using only the target structure. It never sees your system or your data, so this is its independent opinion. 1 Ask Claude. 2 Review: change any cell, add a row it missed, remove a wrong one. 3 Download (Excel) to edit many rows, then Upload my corrections. 4 Finalize suggestions when the list is right."
- Fix: an uploaded table list must not produce 108 identical rows with 0 fields (seen as `ANLA` x108). Table names are unique; fields come from the file.

## Step 3 Source structure (M29)
Builds on the field dictionary import of M21 (`importFieldDictionary`, `state.dictionary`, `verifyTablePlan`), which today sits in the Sources step. It gets its own step and learns the richer columns.
- Shows the needed tables from the finalized suggestions. **Download list of needed tables** and **Upload source structure**.
- Required columns: Table and Field. Optional, stored when present: Description, Type, Length, Decimals, Key, Mandatory, Check table, Data element.
- Column recognition by alias, so any system's export works: Table (TABNAME, Table, Table Name), Field (FIELDNAME, Field, Column), Description (DDTEXT, Description, Text), Type (DATATYPE, Type), Length (LENG, Length), Decimals (DECIMALS), Key (KEYFLAG, Key), Check table (CHECKTABLE). The upload proposes the match, the user corrects it once, and can save it as a named template for reuse. Explicit options of `importFieldDictionary` stay supported.
- When a file has both an internal length (INTLEN) and a user-facing length (LENG), the user-facing one is used. Nothing in the engine knows these names; they are only aliases.
- Rows with field name `.INCLUDE` (any name starting with a dot) are skipped, as today.
- Status: "Received X of Y tables, N missing", with the missing tables listed. A partial set is allowed.
- The Sources step keeps data files only, and its field dictionary upload is replaced by a link to this step.
- Sample: `field_dictionary.xlsx` (15 tables, 1,107 rows, with DDTEXT, DATATYPE, LENG, DECIMALS). The first sample `field_dictionary_asset.xlsx` (no descriptions, INTLEN only) must still load.

## Step 4 Generated mapping (M30)
Runs when the user leaves step 3 or presses Generate mapping.

| Case | Result |
|---|---|
| Suggested table and field exist in the structure | Mapped, green |
| Field missing in a received table | Claude (structure only) picks the closest real field; yellow with a reason |
| No close field | Unmapped, red, candidates listed |
| Table structure not received | Left as suggested, marked "structure missing" |
| User edited the row | Kept as edited |

- Descriptions and types, when the structure has them, are used for the closest-field match (yellow), not only names.
- Rules run first and need no Claude. Claude is used only for the yellow and red gaps, one job, structure only.
- The result loads straight into Map and is also downloadable as the mapping sheet (SPEC-045 layout).
- Version 1 is direct mapping only. Type and length checks, join proposals from check tables and routines are version 2.
- Regenerating keeps manual Map edits.

## Bridge status (M31)
- A status light near the page header: green "Claude bridge running", red "not running", from GET `/health`.
- Not running: **Start bridge**. Running: **Restart bridge** asks "This stops the running bridge and starts a new one. Continue?" and acts only on confirm.
- A browser cannot start or kill processes, so a dev-server endpoint in `apps/mapping-studio/vite.config.ts` does it: start runs `node apps/cli-bridge/start.mjs`, restart ends the process listening on the bridge port first. It exists in dev mode only and accepts requests from the local app only.

## Acceptance Criteria
- AC-1 Source suggestions request never contains structure data (payload check).
- AC-2 A user-edited row survives Ask again, Upload my corrections and regenerate.
- AC-3 Finalize locks the list; Reopen warns when a mapping exists.
- AC-4 A suggestions Excel downloaded and uploaded unchanged gives the same rows and tags.
- AC-5 Uploading a table list never creates repeated identical rows.
- AC-6 Both samples load as structure with no SAP-specific code: `field_dictionary_asset.xlsx` (12 tables, no descriptions) and `field_dictionary.xlsx` (15 tables, with descriptions, types and lengths); `.INCLUDE` rows are skipped; the user-facing length wins over the internal one.
- AC-7 A second business object (Profit Center fixtures) goes through the same flow with no code change.
- AC-8 Green, yellow, red and "structure missing" appear as in the table above; Claude is called only for gaps.
- AC-9 The bridge light matches `/health`; restart needs confirmation and replaces the old process.

## Error behavior
A broken suggestions or structure file is refused with the reason and changes nothing. A failed Claude gap job leaves rows red with "Not resolved" and offers a retry. A failed bridge start shows the error text.

## Out of scope
Type and length conversion, SAP presets, join proposals, routines and lookups from structure (version 2). Starting the bridge outside dev mode.

## Tests
`tests/milestones/m28-source-suggestions`, `m29-source-structure`, `m30-generated-mapping`, `m31-bridge-status`; Playwright in `apps/mapping-studio/e2e/`.
