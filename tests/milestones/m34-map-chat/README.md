# M34 Map chat

Design: `docs/superpowers/specs/2026-11-25-map-and-source-files-design.md`, Part C. Plan: `docs/superpowers/plans/2026-11-26-m34-map-chat.md`.

| Statement | Covered by |
|---|---|
| A fixed `map-assist` job with a strict, structure-only input; data-like keys are refused; the answer is checked mechanically | `M34-01` to `M34-05` |
| The request holds the scoped structure, all source tables and the current mapping by names; the guard passes | `M34-06`; e2e "the preview shows what is sent" |
| Every change is validated: unknown target or source dropped with a reason; outside the structure dropped | `M34-07`, `M34-08` |
| A change to an approved row is shown only when the user selected that field or named it | `M34-09`; e2e "a card for an approved row nobody asked about is not shown" |
| Apply makes a "needs review" mapping (or a constant, or removes one); applying twice leaves one mapping | `M34-10`, `M34-11`; e2e "Apply makes a needs-review mapping" |
| Apply, Skip and Apply all; nothing changes without the user | e2e "a question about the selected field ...", "Apply all applies the rest" |
| Without the bridge the chat says so and keeps what was typed | e2e "without the bridge the chat says so" |
| The field stays in scope after its editor closes; "Use the whole structure" resets it | e2e (both chat flows) |

Not in M34 (planned in M35): the conversation saved with the project, undo of applied changes, the memory feed. Lookups and conditions are not proposed by the chat; they stay in the editor.

Run: `npx vitest run tests/milestones/m34-map-chat` and `npx playwright test map-chat --project chromium` from `apps/mapping-studio`.
