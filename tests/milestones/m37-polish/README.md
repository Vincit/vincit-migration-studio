# M37 Polish (deferred items from M32 to M34)

- Two sheets of one workbook named like the same table: the first attaches, the second waits in the unmatched list with the reason and can be assigned by hand (before, the last one replaced the first silently). `M37-01` to `M37-03`.
- Cancel for a running chat question. The browser aborts the request; the bridge stops the Claude call (`Runner` gets a signal, `runJob` makes no further attempt). `M37-04`, `M37-05`, e2e in `map-chat.spec.ts`.
- Undo for "Remove them and rebuild" in Source structure: the same Undo bar as for deleted mappings (e2e in `map-over-structure.spec.ts`).

Not done, with reason: duplicate structure names in the chat (the scope is by id and only that structure is sent, so no ambiguity reaches Claude); saving match reports and column fixes across app close (fixes are keyed by file-specific column ids that change on re-import; needs its own design).

## Review fixes (fresh review of M35 to M37)
- Undo of the rebuild expires once anything else changes the project, and restores the rows and attached files too (`undoRestored`). `M37-06`, e2e.
- A chat card remembers what the field's mapping looked like when it was made and is not applied if it changed since. `M37-07`.
- The "is this the bridge" check needs `start.mjs` and the bridge folder. `M37-08`.
- The dev-server plugin survives a missing `npm` and closes its log handle; the runner survives a write error on stdin after a cancel.
- Known, left: a restart stops the bridge but a `claude` call already running keeps running until it ends.
