# M29 Source structure step

SPEC-047, step 3. A Source structure stage between Source suggestions and Sources: upload the structures of the tables the finalized suggestions need, see what is received and missing.

| AC / requirement | Covered by |
|---|---|
| AC-6 both samples load, `.INCLUDE` skipped, user-facing length wins | `M29-02` to `M29-04`; both real sample files were also checked by hand (15 tables / 1,055 fields with descriptions; 12 tables / 1,149 fields without) |
| Columns found by alias, any system | `M29-01`, `M29-05`, `M29-06` |
| xlsx with a title row, csv, refusal naming found columns | `M29-08` to `M29-11` |
| Received X of Y, case ignored, unneeded tables not counted | `M29-12` to `M29-14` |
| Stage order and label | `M29-15` |
| Saved column templates, files nobody recognises | `M29-16`, `M29-17`; e2e `structure-stage.spec.ts` |

Run: `npx vitest run tests/milestones/m29-source-structure` and `npx playwright test structure-stage --project chromium` from `apps/mapping-studio`.
