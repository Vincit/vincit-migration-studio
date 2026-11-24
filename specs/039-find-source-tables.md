# SPEC-039 Tables stage: find source tables

Design: `docs/superpowers/specs/2026-11-24-target-first-mapping-design.md`. Milestone M20. Builds on SPEC-038.

## Objective
A new step 2, Tables, between Target and Sources. It produces the Extract Table List: which source tables the target needs. Claude CLI proposes it from the target structure, or the user uploads a list. Wizard order becomes Target, Tables, Sources, Map, Test, Ready.

## Functional Requirements
1. Stage order `target, tables, sources, map, test, ready`. Classic mode (`?legacy=1`) still opens on Sources. Tables never blocks Ready.
2. `TablePlan` (studio-model): origin `claude` or `upload`, status `proposed` or `accepted`, tables with key fields, fields to extract, selection, join to, used by, sources. Saved with the project as an optional field; projects without it load unchanged.
3. Upload on screen (drag and drop or browse): `.xlsx`, `.csv`, `.json`. Excel and CSV headers are matched loosely (case, brackets): `Table` or `ECC Table`, `Fields to Extract (SE16N)`, `Mapping Sheets Used` read as Used By.
4. Ask Claude: request built from the target (names, types, lengths only), a preview of the exact payload, then a send button. Disabled with an explanation when the bridge is not running. Answer is validated; `needs-review` shows the issues; the list is always `proposed` until accepted.
5. Download the list as Excel and JSON. Excel reads back through upload.
6. After acceptance the stage shows which tables are still to load in Sources.

## Acceptance Criteria
- AC-1 New order in the stepper; classic mode unchanged.
- AC-2 Upload, accept, download work with no bridge and no Claude.
- AC-3 The request holds structure only and passes the harness payload check.
- AC-4 A bad file or bad answer is refused with a message, nothing is stored.
- AC-5 Save and reload keep the list; old projects still open.

Out of scope: loading the tables themselves (M21), verifying fields against structure headers (M21).

Tests: `tests/milestones/m20-find-tables`, `apps/mapping-studio/e2e/tables-stage.spec.ts`.
