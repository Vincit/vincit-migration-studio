# SPEC-040 Import ECC structures

Design: `docs/superpowers/specs/2026-11-24-target-first-mapping-design.md`. Milestone M21. Builds on SPEC-039.

## Objective
After the table list, the user gives the real table structures: header-only files, dumps, and SAP dictionary exports. The app checks every proposed field against them (Verified, or check in SE11) and shows which tables are still to load. Claude's field lists come from public knowledge and are never trusted until checked here.

## Functional Requirements
1. Sources shows "Tables to load" when a table list exists: per table loaded or not, and how many fields are verified.
2. Upload on screen (drag and drop or browse): table files (`.csv`, `.xlsx`, header-only allowed, matched to a table by dataset name), descriptions (DD02T/DD03T `.csv`), and the existing DD03L field dictionary.
3. `importTextDictionary` (file-import): TABNAME and DDTEXT required, FIELDNAME marks field texts, DDLANGUAGE E wins. Names and texts only.
4. `descriptionEditsFromTexts` applies texts to loaded tables and fields, ignoring the rest. Applied through the existing `applyDescriptions` and `projectEdited`.
5. `verifyTablePlan` (studio-model): per table, the structure source (dictionary first, else loaded file headers, else none) and per field verified, missing or unchecked. A field is missing only when the real structure is known and lacks it. Matching ignores case.
6. The Tables stage shows the check per table: Verified (n), "n verified, not in table: X", or "Check in SE11".

## Acceptance Criteria
- AC-1 A header-only file marks its table loaded and verifies fields without any rows.
- AC-2 With no structure, fields are unchecked, never reported as wrong.
- AC-3 The dictionary verifies tables that are not loaded yet.
- AC-4 Descriptions only touch loaded tables and fields; unmatched files say so.
- AC-5 Nothing from DD02T/DD03T/DD03L contains row data and nothing is sent anywhere.

Out of scope: proposing the mapping (M22).

Tests: `tests/milestones/m21-import-structures`, `apps/mapping-studio/e2e/tables-stage.spec.ts`.
