# SPEC-046 Fill the Field List with Claude

Design: `docs/superpowers/specs/2026-11-24-target-first-mapping-design.md`. Milestone M27. Replaces the "propose from loaded tables" flow of SPEC-041 and the table-finding job as the main path.

## Objective
Send the target's Field List to Claude and get every field filled with the most likely source Table and Field, with Comments, from SAP knowledge and web search. No source tables need to be loaded first. The table list to extract is built from the answers. Checking against real structures comes afterwards and never blanks anything.

## Functional Requirements
1. Job `fill-field-list`: input is the Field List only (`fieldList`: id, sheet, group, description, importance, type, length, decimals, SAP field), plus entity, system, scope and target name. Never data. The key `rows` is refused by the data guard, so the list is `fieldList`.
2. Answer per field: `kind` (direct, combine, lookup, constant, derived, none), `sources` (table and field), `confidence` (high, medium, low), `comments`. Plus the tables used with a description. Constant, derived and none must explain themselves in the comment.
3. Mechanical checks with guided retry: every row once, direct has one source, none has none, every source table is described, constants and derived values carry a comment.
4. The app sends the Field List in chunks of 48 rows, one call each, with progress. Each chunk is merged and saved as it arrives. After a failure the button reads "Continue (N rows left)" and sends only the unanswered rows.
5. The table list (`TablePlan`) is derived from the answers: each table, its fields to extract, the sheets it feeds, its description.
6. Confidence: while a source cannot be checked, Claude's own confidence shows (high green, medium yellow, low red) and the reason says "Not checked against your tables yet". When a table is loaded or in the dictionary and lacks the field, the row is red. When it has the field, the usual checks apply.
7. The filled Field List downloads as Excel in the mapping sheet layout (SPEC-045).

## Acceptance Criteria
- AC-1 The request holds the Field List and no data, and passes the harness payload check.
- AC-2 Every row is answered once or the call retries; a missing row is named.
- AC-3 A failed chunk keeps the finished ones; Continue sends only the rest.
- AC-4 The table list matches what the answers use.
- AC-5 Unverified fields are not marked wrong; a field absent from a known structure is red.

Out of scope: filling SAP Structure, applying unverified rows as mappings (they need the table loaded).

Tests: `tests/milestones/m27-fill-field-list`, `apps/mapping-studio/e2e/tables-stage.spec.ts`.
