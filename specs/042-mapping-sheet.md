# SPEC-042 Mapping sheet in Excel

Design: `docs/superpowers/specs/2026-11-24-target-first-mapping-design.md`. Milestone M23. Builds on SPEC-041.

## Objective
The user works in Excel when that is easier. The app exports a mapping sheet, a copy of the template's Field List with Table and Field columns for the source. The user fills it in Excel, sends it back (upload), and the app reads it. The template itself is never changed.

## Functional Requirements
1. Download `Mapping_Sheet.xlsx` from Map, Proposed mapping. Sheets: Mapping (one row per target field), Read me, and Source tables when a table list exists.
2. Mapping columns: Sheet Name, Group Name, Field Description, Importance, Type, Length, Decimal (as the Field List), Target Field (the key), Table, Field, Kind, Note, Confidence, Rationale. Confidence and Rationale are information only.
3. Rows are filled from the proposal, else from the existing mapping, else left empty. The sheet can be downloaded with no proposal, as a blank form.
4. Several source fields: comma separated in the same order in Table and Field (one table with several fields is allowed). Kind is optional: one source is direct, several are combine, none is none.
5. Upload `.xlsx`, `.csv` or a proposal `.json`. Rows are matched by Sheet Name and Target Field, headers loosely (case, spaces). The first sheet that has those columns is used.
6. Bad rows are skipped with a reason shown per row: not a target field, table and field counts differ, unknown Kind, direct with several sources, none with a source. Nothing is dropped silently.
7. An uploaded sheet goes through the same scoring and apply path as any proposal. "Apply everything from this sheet" applies and approves all bands, because the user has reviewed it.

## Acceptance Criteria
- AC-1 The sheet has one row per target field with the Field List columns.
- AC-2 A filled sheet reads back to the same sources (Excel round trip).
- AC-3 Bad rows are reported, good rows still apply.
- AC-4 A file without Sheet Name and Target Field is refused.
- AC-5 Works with the bridge off.

Out of scope: editing the template file itself, formatting and colours in the sheet, reading the sheet by position instead of names.

Tests: `tests/milestones/m23-mapping-sheet`, `apps/mapping-studio/e2e/proposal.spec.ts`.
