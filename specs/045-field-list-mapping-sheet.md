# SPEC-045 Mapping sheet in Field List order

Design: `docs/superpowers/specs/2026-11-24-target-first-mapping-design.md`. Milestone M26. Replaces the column layout of SPEC-042 and SPEC-044.

## Objective
The mapping sheet reads like the template's Field List: every target field is one row, in the Field List order, followed by the source Table, Field and Comments. The user sees each target field and what feeds it.

## Functional Requirements
1. Columns in this order: Sheet Name, Group Name, Field Description, Importance, Type, Length, Decimal, SAP Structure, SAP Field, then Table, Field, Comments. One row per target field, sheet name on every row (the filter and the upload need it). No group header rows.
2. SAP Structure is empty for now: the target model does not keep it. It stays so the column order matches the template.
3. Table and Field hold the source. Several source fields are separated by commas in the same order.
4. Table and Field cells take the colour of the confidence: green, yellow, red, grey (no source). The user's own entries are plain yellow. There are no separate Kind, Confidence or Rationale columns.
5. Comments: the first line is generated ("Green: Same meaning.", "No source: ...", with the kind in brackets for combine, constant and lookup). Further lines are the user's.
6. Reading: rows are matched by Sheet Name and SAP Field (sheets with the old Target Field column still read). Kind is inferred: one source is direct, several are combine. A row with no Table and Field is not an answer. The generated first line of a comment is not stored as a note; the user's lines are.
7. The table list stays a separate file.

## Acceptance Criteria
- AC-1 The first nine columns equal the Field List order, then Table, Field, Comments.
- AC-2 Tone follows the band; none is grey with its reason.
- AC-3 A downloaded sheet uploads back unchanged; the generated comment line is not read as a note, the user's lines are.
- AC-4 Old sheets with Target Field still read.

Out of scope: filling SAP Structure, a Kind column, constants and lookups entered in the sheet.

Tests: `tests/milestones/m23-mapping-sheet`, `m25-styled-sheets`, `apps/mapping-studio/e2e/proposal.spec.ts`.
