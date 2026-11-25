# M28 Source suggestions step

SPEC-047, step 2. The Tables step becomes Source suggestions: ask Claude, edit inline, download and re-upload the Excel, finalize and reopen.

| AC | Covered by |
|---|---|
| AC-1 request holds no structure data | unchanged job and payload guard (`m27-fill-field-list` M27-01) |
| AC-2 edited rows survive Ask again, corrections upload | `M28-02`, `M28-05`, `M28-06` |
| AC-3 finalize locks, reopen unlocks | `M28-07` to `M28-10`; e2e "corrections upload, inline edit, filter, finalize and reopen" |
| AC-4 download then upload gives no changes | e2e "the downloaded suggestions upload back with no changes" |
| AC-5 table list upload never repeats rows | `M28-11`, `M28-12` |

Not covered by a test: the confirm shown when reopening with existing mappings (`window.confirm`).

Run: `npx vitest run tests/milestones/m28-source-suggestions` and `npx playwright test tables-stage --project chromium` from `apps/mapping-studio`.
