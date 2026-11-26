# M33 Test and run on attached data

Design: `docs/superpowers/specs/2026-11-25-map-and-source-files-design.md`, Part B (step 6).

| Statement | Covered by |
|---|---|
| Map from structure alone, attach files by column name, then test: the output has the attached rows | e2e "map from structure, attach files with reordered columns, then test" |
| Tables a mapping reads that have no rows are listed; tables no mapping reads are not | `M33-01`, `M33-02` |
| Testing before the files are attached says which tables are empty and points to Source files; Run is off | e2e "testing before the files are attached" |
| The full run waits only for the tables a mapping reads, not for every structure-built table | `OutputSection` uses `mappedDatasetsWithoutData` (existing full-run e2e still passes; no new test) |
| Attaching rows refreshes join suggestions (they use the values) | `M33-03` |

Run: `npx vitest run tests/milestones/m33-run-on-attached-data` and `npx playwright test run-on-attached-data --project chromium` from `apps/mapping-studio`.
