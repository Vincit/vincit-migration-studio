# M30 Generated mapping

SPEC-047, step 4. Finalized suggestions plus received structures give source datasets (no rows) and a pre-filled Map. Claude (structure only) helps only with near-misses.

| AC / requirement | Covered by |
|---|---|
| Datasets from structure, no rows, stable ids | `M30-01` to `M30-04` |
| AC-8 generated mapping, green/yellow applied for review, missing tables listed, edits and existing mappings kept, case ignored, idempotent | `M30-05` to `M30-10` |
| Gaps, request limited to gaps and passes the payload guard, bad answers ignored, edited rows never changed | `M30-11` to `M30-14` |
| AC-7 a second business object with no code change | `M30-15` |
| Panel: disabled reason, generate, summary, near-miss count and bridge reason, download | e2e `structure-stage.spec.ts` (M30 tests) |

Not covered by an automated test: the real Claude call for near-misses (bridge off in e2e); the prompt and job are unchanged from M22.

Run: `npx vitest run tests/milestones/m30-generated-mapping` and `npx playwright test structure-stage --project chromium` from `apps/mapping-studio`.
