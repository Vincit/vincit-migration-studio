# M37 Polish (deferred items from M32 to M34)

- Two sheets of one workbook named like the same table: the first attaches, the second waits in the unmatched list with the reason and can be assigned by hand (before, the last one replaced the first silently). `M37-01` to `M37-03`.
- Cancel for a running chat question. The browser aborts the request; the bridge stops the Claude call (`Runner` gets a signal, `runJob` makes no further attempt). `M37-04`, `M37-05`, e2e in `map-chat.spec.ts`.
- Undo for "Remove them and rebuild" in Source structure: the same Undo bar as for deleted mappings (e2e in `map-over-structure.spec.ts`).

Not done, with reason: duplicate structure names in the chat (the scope is by id and only that structure is sent, so no ambiguity reaches Claude); saving match reports and column fixes across app close (fixes are keyed by file-specific column ids that change on re-import; needs its own design).
