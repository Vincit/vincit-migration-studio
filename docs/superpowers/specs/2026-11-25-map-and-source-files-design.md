# Map first, then source files, with a Map chat: design

Status: draft for approval. Builds on SPEC-047 (M28 to M30). Replaces its "Generate mapping as the main step" idea.

## Intent

The user is a migration consultant. The goal is to map a set of source files (extracts from the source system) to a target structure file and then transform them into the target format. Mapping must be possible before any data exists; the transformation runs afterwards on the approved mapping. The consultant decides the mapping. Claude helps, and never approves anything.

## Where we are

- Steps 1 to 3 are built and reviewed: target, open-ended Claude suggestions (finalized by the user), source table structures (any system, columns found by alias).
- M30 added an optional automatic step: structure-built datasets with no rows, and the suggestions applied as "needs review" mappings. It exists and works, but it treats mapping as a job the app does. This design makes it a head start only.
- The Map step (mapping table, visual two-panel mapper) never reads rows, so it can run on structure-only datasets. Not yet verified end to end in a browser with generated datasets; that is part of Part A.
- Getting real data into the mapped tables is not designed. The existing attach step (`rowsAttached`) needs identical columns in identical order, which real extracts will not have.

## Goals

1. Map in the visual and table views over structure-only source tables, with the suggestions and Claude as help.
2. A clear process to get source files: what to extract, how to load it, how it attaches to the mapped tables, and what happens when it does not fit.
3. A chat next to the Map that talks to Claude through the bridge and proposes mapping changes the user applies.

## Non-goals

- Connectors that pull data from the source system. Files first; extractors later as another adapter (existing decision).
- Type and length conversion proposals, join proposals from check tables (SPEC-047 version 2).
- Streaming chat answers.

## Anti-goals (a failure even if it technically works)

- Claude changing the mapping without the user applying it.
- Any data row reaching Claude, in suggestions, near-miss help, or chat.
- Mappings lost or relabelled silently when a structure or a file changes.
- A design that only works for the asset sample. Every part stays generic.

## The flow

| # | Step | State |
|---|---|---|
| 1 | Target structure | done |
| 2 | Source suggestions (Claude, independent, finalized by the user) | done |
| 3 | Source structure for the tables the suggestions need | done |
| 4 | **Map** over structure-built tables, with an optional pre-fill, Claude near-miss help, and the Map chat | Part A and C |
| 5 | **Source files**: extract list, upload, attach by column name, mismatch handling | Part B |
| 6 | Test on real rows, full run, export | exists; needs Part B |

## Part A: Map over structure-only tables

- Map is the main step. Opening it with structure-built tables must show every source table and field with description, type, length and key, in both views, with no data warning that blocks mapping.
- "Generate mapping" becomes "Pre-fill from suggestions", optional, never required, run only by the user. It keeps the M30 rules: confident suggestions become "needs review"; user edits and existing mappings are never changed.
- Pre-fill must not lose work. Before it replaces the structure-built tables it lists the mappings that would be dropped (a source field left the structure) and does nothing unless the user confirms. Loading a new structure never relabels the existing structure-built fields. (These are the M30 review findings #1 and #2.)
- Rows Claude chose as a near-miss are at most yellow and say so; rows whose table has no structure yet are shown as waiting, not green. (M30 review #3 and #4.)
- A target field with no mapping shows why and offers candidate source fields from the structure (name and description similarity), so red rows are not dead ends.
- The Map shows which source tables still have no structure and which have no data yet, as information, not errors.

## Part B: Getting the source files

This part has the most open questions; my calls are marked and are for the user to correct.

1. **Extract list.** The app already produces the needed tables with fields to extract and selection hints (Needed_Tables.xlsx). My call: keep that as the request the consultant takes to the source system, one file per table.
2. **Upload.** Files (csv or xlsx) are dropped on a screen that lists the mapped tables and marks each one received or missing. A file is matched to a table by its name (the existing rule strips system prefixes and date stamps, for example `S4H_ANLA_20261105.csv` gives `ANLA`); the user can assign an unmatched file to a table by hand.
3. **Attach by column name, not by order.** A new attach step matches the file's headers to the structure's fields by technical name first, then by display name, case and spaces ignored. Order does not matter. The result is rows aligned to the structure's field ids, so existing mappings keep working. This replaces the strict order-and-equal attach for this flow; the old reattach on reopening a saved project is unchanged.
4. **Mismatch handling.** My call: show a per-table report (matched, missing in the file, extra in the file). Missing columns warn and give empty values; extra columns are ignored; a file with no matching columns at all is refused. The user can fix a header match by hand in the report. Nothing is dropped silently, and the report is saved.
5. **No double tables.** Data attaches to the structure-built table; it never creates a second table with the same name. (M30 review #5.)
6. **Data stays local.** Rows are kept in the project folder as today and never sent to Claude.

## Part C: Map chat

A panel next to the Map where the user writes in plain words and Claude answers and proposes changes. Decided with the user:

- Claude may propose changes to approved rows **only when the user asks about that field**; always as a change card.
- Scope is **the selected field or structure**, which keeps the payload small and the answer fast.
- The conversation is **saved with the project**.

How it works:

- A new fixed bridge job (for example `map-assist`) with a fixed prompt in the prompt repo and a strict answer: `{ reply: string, changes: Change[] }`. A change is one of: set direct source, set constant, set lookup or condition by existing kinds, remove mapping, add a comment. The bridge still runs only allow-listed jobs.
- The app validates every change before showing it: the target and any source field must exist, a change to an approved row is dropped unless the user's message named that field. Invalid changes are dropped and reported.
- Changes appear as cards with Apply, Skip and Apply all. Applied changes become "needs review", can be undone, and feed the learning memory.
- Structure only: target and source structure, the selected field's current mapping, and the last few messages. The existing payload guard applies, with the "show what will be sent" preview.
- History is stored in the project file with its own schema entry, containing text and structure names only. Old projects without it load unchanged. (A saved-project schema gap has already caused one bug in this work, so a save and reopen test is required.)
- One call per message; answers take seconds to minutes. The panel shows progress and keeps the user's text on failure.

## Approaches considered

For attaching data: (a) by column order, as today. Simple, but real extracts rarely match the structure's order or width. (b) By column name with a report and manual fix. My pick. (c) Ask Claude to match columns. Rejected: it would need the headers sent out, and names matching is deterministic and enough.

For the chat: (a) free chat through the CLI, no fixed job. Rejected: breaks the bridge rule and cannot be validated. (b) Fixed job with typed changes. My pick. (c) Chat that applies changes directly. Rejected: breaks "AI proposes, humans approve".

## Proposed milestones (to confirm)

| M | Scope |
|---|---|
| M31 | Map over structure-only tables: verify both views, the M30 review fixes, pre-fill as optional with confirm before dropping mappings, candidates for red rows, waiting-for-structure display |
| M32 | Source files part 1: upload screen, file-to-table matching, attach by column name, mismatch report |
| M33 | Test and full run on attached data for structure-built tables; no duplicate tables |
| M34 | Map chat: `map-assist` job, prompt, validation, change cards |
| M35 | Chat history saved with the project, memory feed, undo |
| M36 | Bridge status light with Start and Restart (the former M31) |

## Open questions for the user

1. Who extracts the files, and is one file per table the right shape? (My call: yes.)
2. Do the file headers carry technical names, display names, or either? (My call: either.)
3. Missing columns: warn and continue, or block? (My call: warn and continue; refuse only when nothing matches.)
4. Is the milestone order right? M34 and M35 could move earlier if the chat matters more than the file process.

## Left to the builder

Exact card layout of the chat and the candidate list, the similarity measure for candidates (reuse the existing name and description overlap), the schema names of the chat history, and the message wording.
