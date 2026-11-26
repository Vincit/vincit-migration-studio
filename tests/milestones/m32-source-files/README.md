# M32 Source files

Design: `docs/superpowers/specs/2026-11-25-map-and-source-files-design.md`, Part B. Plan: `docs/superpowers/plans/2026-11-26-m32-source-files.md`.

| Statement | Covered by |
|---|---|
| Map comes before Source files; the stage is called Source files; unmapped structure-built tables are not an alarm | `M32-01` to `M32-03`; e2e "the stages are ..." |
| A file attaches to a table by column name, technical or display name, any order, case, spaces and underscores ignored | `M32-04`, `M32-05` |
| Missing columns warn and give empty cells; extra columns are ignored and listed; no matching column refuses | `M32-06`, `M32-07`, `M32-08`, `M32-15` |
| A column serves one field only; a column can be assigned by hand | `M32-09`, `M32-10`; e2e "an extra one can be matched by hand" |
| A file goes to the table of its name, never a second table; a file for no table is reported and can be assigned | `M32-11` to `M32-13`; e2e "adds no second table", "listed and can be assigned" |
| Attaching again replaces that table's rows; rebuilding the structure keeps rows aligned to the fields; the run goes out of date | `M32-14`, `M32-16`, `M32-17` |
| The screen lists every table as received or missing with the report | e2e "reordered columns attaches by name" |

Not covered: the report is shown on the screen, it is not saved with the project (rows are not saved either; files are attached again on reopening).

Run: `npx vitest run tests/milestones/m32-source-files` and `npx playwright test source-files --project chromium` from `apps/mapping-studio`.
