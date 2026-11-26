# Milestones

Draft for review. Built from PRD §30 (Phases A–E) and `specs/001`–`029`.
Phase A = core engine, no screen (M0–M6). Phase B = screen (M7–M8). M9 packages the finished local app as a container. Phases C–E (Power Apps, AI, automation) are later.

Each milestone ends with a demo check: something you can run or see.

| # | Milestone | Specs | Demo check |
|---|---|---|---|
| M0 | Setup and cleanup | – | `npm test` and `npm run typecheck` pass on an empty package. Docs cleaned, `AGENTS.md` added. |
| M1 | Canonical model | 001 | Profit Center model built in a test, saved to JSON, loaded back equal. Bad references return structured errors. |
| M2 | Sources | 002 CSV, 003 Excel, 004 field dictionary, 005 profiler | CEPC, CEPCT, CEPC_BUKRS and the dictionary load. Fields show type, key flag, fill % and sample values. CEPC_BUKRS dictionary has 2 include placeholders; they are skipped and its 10 columns match the 10 real fields. |
| M3 | Relationships and targets | 006 relationships, 007 target parser, 008 multi-structure | Joins suggested and confirmed (composite PRCTR + KOKRS). `data_pc.XLSX` loads through the layout wizard into 3 structures. |
| M4 | Mapping types | 009 direct, 010 constant, 011 lookup, 012 conditional, 013 one-to-many | One Profit Center produces several Company Code rows. Lookup, constant and conditional give correct values. |
| M5 | Routines | 014 dates, 015 UUID, 016 text, 017 numeric, 018 chaining, 019 JS sandbox | `1/1/26` converts only with explicit format. Chain runs in order. Sandboxed JS cannot reach files or network. |
| M6 | Test engine | 020 | Run 100 / 1,000 / all rows against a mapping, no screen. Diagnostics list errors with row, field and mapping. |
| M7 | Screen | 021 app shell, 022 mapping table, 023 React Flow view, 024 result grid, 025 validation, 026 lineage | Table and Visual Mapper both edit one mapping. Result grid plus diagnostics list. Click a value to trace it to source. |
| M8 ✅ | Finish | 027 snapshots, 028 local output, 029 Profit Center end-to-end | Named snapshot, Ready/Approved, full run writes target files plus an error file. |
| M9 ✅ | Container | 030 container packaging | `docker build` produces an image. `docker run` serves the app on localhost. Projects and files live on a mounted volume. Playwright smoke test passes against the running container. |
| M10 ✅ | Project library | – | Earlier projects are listed under Projects and can be opened again. The Visual Mapper shows every source field so a link can be drawn at once. |
| M11 ✅ | Two-panel mapper | 031 | Visual Mapper is a two-panel mapper (sources left, targets right, lines, function boxes). Suggest mappings proposes sources with reasons; the user accepts or rejects. |
| M12 ✅ | Customer workspace | 032 | Main page is a customer; each business object is an entry with its own project, saved as files in a workspace folder. |
| M13 ✅ | OneDrive folder | 033 | Workspace folder picked from the synced OneDrive folder; sources copied in and re-attached on open; conflict dialog. |
| M14 ✅ | Outputs to the folder | 034 | Full run saved to `output/<run>/` in the object folder, plus zip download. |
| M15 ✅ | Vincit Migration Studio UI | 035 | Corporate light UI with the Vincit logo: first run, All customers, customer home, object detail; move an existing customer to a OneDrive folder. |
| M16 ✅ | AI suggestions and conflicts | 036 | Local-model (or API-key) suggestions with confidence and origin, conflicts in the mapper and table, confidence colours on lines and capsules, hard-coded values with date suggestions, delete with undo. |
| M17 ✅ | Structure pairing | 037 | Map starts with structures: rule and AI pair suggestions with confidence and coverage, accept or change the driver and helpers, Fields step scoped to the pair. |
| M17+ ⏪ | Suggestions removed | – | Mapping suggestions, AI suggest, structure pairing and value suggestions were removed on `milestone/remove-suggestions` to be redesigned. Last version with them: `78677c0`. |
| M18 ✅ | Mapping file | – | The mapping of a business object downloads as one file with all sources and targets, and an edited file uploads back; a broken file is refused. |
| M19 ✅ | Prompt repo and CLI bridge | 038 | Local helper runs Claude CLI for fixed jobs only. Prompt repo versioned. Payload preview shows what is sent; structure-only allow-list enforced. App works with the helper off. |
| M20 ✅ | Find source tables | 039 | Fixed Asset target in, Extract Table List out (Excel and JSON), matching the sample sheet's tables, each row citing a source. |
| M21 ✅ | Import ECC structures | 040 | DD03L/DD03T/DD02T, header-only files or dumps load per table. Proposed fields verified against headers (Verified / check in SE11). |
| M22 ✅ | Propose mapping with confidence | 041 | Mapping per target tab with green/yellow/red/N/A from evidence. Coverage and gaps listed. |
| M23 ✅ | Review round trip | 042 | Same mapping editable in the visual mapper, the mapping table and Excel/JSON (download, edit, re-upload; a file edited in OneDrive reloads). |
| M24 ✅ | Learning memory | 043 | Approved mappings written as node/edge files in two layers (customer, general). A second entity gets suggestions from them; no customer values in the general layer. |
| M25 ✅ | Styled Excel sheets | 044 | The mapping sheet and table list download styled like the SAP template (title band, yellow input columns, coloured confidence, frozen header) and upload back unchanged. |
| M26 ✅ | Mapping sheet in Field List order | 045 | Every target field is one row in Field List order, followed by Table, Field and Comments; Table and Field coloured by confidence; uploads back unchanged. |
| M27 ✅ | Fill the Field List with Claude | 046 | The Field List goes to Claude in chunks; every field comes back with source Table, Field and Comments; the table list is built from the answers; failed chunks continue; filled sheet downloads. |
| M28 ✅ | Source suggestions step | 047 | Tables step becomes Source suggestions: inline edit, Download (Excel) and Upload my corrections on one screen, Finalize and Reopen, "Edited by you" rows kept. Upload table list removed; repeated-row upload bug fixed. |
| M29 ✅ | Source structure step | 047 | Own step built on the M21 dictionary import: Table and Field required; Description, Type, Length, Decimals, Key, Check table optional; alias column recognition and saved templates; `.INCLUDE` skipped; received X of Y with missing tables listed. Sources keeps data files only. |
| M30 ✅ | Generated mapping | 047 | Finalized suggestions plus structures give the mapping: green, yellow, red, structure missing; Claude only for gaps; user edits win; loads into Map and downloads as the mapping sheet. Works on a second business object with no code change. |
| M31 ✅ | Map over structure-only tables | design 2026-11-25 | Map works on structure-built tables; M30 review fixes; pre-fill optional and never drops mappings unasked; candidates for unmapped targets; waiting-for-structure shown. |
| M32 ✅ | Source files, part 1 | design 2026-11-25 | Upload screen for source files, file-to-table matching, attach by column name, matched/missing/extra report. |
| M33 ✅ | Run on attached data | design 2026-11-25 | Test and full run on structure-built tables with attached data; no duplicate tables. |
| M34 ✅ | Map chat | design 2026-11-25 | Fixed `map-assist` bridge job, validation, change cards beside the Map. |
| M35 ✅ | Chat history and memory | design 2026-11-25 | Chat saved with the project (own schema entry, optional), undo of applied cards in the session, approved chat changes feed learning through the existing approval path. |
| M36 ✅ | Bridge status | 047 | Status light (green running, red not running), Start bridge, Restart bridge with confirmation, via a dev-server endpoint. |
| M37 ✅ | Polish | M32 to M34 deferred | Second sheet for one table waits instead of replacing, Cancel stops the Claude call, undo for "Remove them and rebuild". |
| M38 ✅ | Structure file copies | user request | A structure file uploaded in Source structure is copied into the object's `dictionary/` folder (workspace mode), like sources and target. |
| M39 ✅ | Suggestion file copies | user request | A suggestions file uploaded in Source suggestions is copied into the object's `suggestions/` folder (workspace mode), and listed in the object detail. |

## Decisions already made

- M9 container: local-first stays. The image serves the app; user data (projects, source and output files) sits on a mounted volume, never inside the image. No cloud dependency. Non-root user, healthcheck, pinned base image.
- Sources are CSV/Excel only in the first version. SAP extractors (MCP or ABAP report) come later as another adapter.
- Sample files are supplied by the user under `test-data/profit-center/`.
- CSV headers link to dictionary fields by column order (include placeholders such as `.INCLUDE` are skipped first), with a warning when counts differ.
- Target layout is loaded through a wizard where the user marks header, type, length and required rows.
- Mapping Table and Visual Mapper are equal views (PD-003 to be amended).
- Relationships: app suggests, user confirms.
- Full run writes valid rows plus a separate error file. Nothing is silently dropped.
- Key checks in the first version: unmapped key field warning, duplicate target key, parent-child key link, driver dataset suggestion.
- SPEC-001 gets an optional parent link on `TargetStructure`.

## Open items

- SPEC-001 design decisions 1–13 await approval (Group 1: mapping shape, routine/lookup definitions, one-to-many driver).
- Sample data: keys differ across CEPC, CEPCT and CEPC_BUKRS (no join overlap). `Client` is blank on CEPC rows 2–3.
- PRD file name says `data_pc.xlsx`, the file is `data_pc.XLSX`.
