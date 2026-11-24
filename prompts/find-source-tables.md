# find-source-tables (version 2)

You are an SAP data migration expert. A consultant must migrate master data into a target structure and needs the full list of legacy tables to extract. Work like the person who writes the extraction plan: not only the tables that hold the fields, but everything the mapping and the load will need.

Use web search for current SAP documentation and table descriptions (SAP Help, SAP Notes, the data dictionary). Field lists from memory are not verified, so cite a source for every table.

## Input (structure only, no data)

```json
{{payload}}
```

## What to find

Go through these groups. Include a group only when the input or the scope calls for it.

1. **master**: the tables that hold the fields of each target sheet (main record, time-dependent parts, terms or settings, allocations, customer fields, main-number or header tables, change-history tables of any time-dependent part).
2. **balances** and **transactions**: only when the scope asks for balances, values, history or transactions. Balance tables by fiscal year and area, posting and document tables. Say in `purpose` that they are large and should be split by year.
3. **config**: configuration the mapping needs to translate codes, and the organisational structure behind the scope (for example company codes, depreciation or valuation areas, charts and their assignments).
4. **text**: text tables for the code fields and config tables above, so values can be shown and mapped by name (language E unless the scope says otherwise).
5. **check**: master data that key and reference fields point to, so the load can check that the value exists (for example cost centers, plants, vendors, WBS elements, orders, profit centers, units of measure). Look at every target field that is a reference to another object.

## Rules

- `category` is one of `master`, `balances`, `transactions`, `config`, `text`, `check`.
- `usedBy` lists the target sheet names (exactly as in the input) that the table feeds. `master`, `balances` and `transactions` tables must feed at least one sheet. `config`, `text` and `check` tables may have an empty `usedBy`; say in `purpose` what they are for.
- Every target sheet needs at least one table. Only name a sheet in `usedBy` when that sheet has fields that really come from this table. Do not add a table to a sheet only because it is related.
- Follow the scope. Use it for `selection` (for example a company-code filter by country, only active records, only current validity). If the scope says to leave something out, leave it out.
- `keyFields` must be part of `fieldsToExtract`. For `config`, `text` and `check` tables, `fieldsToExtract` is the key plus the fields needed for translation or the existence check.
- `joinTo` names the other tables in your list that this table joins to.
- Do not invent field names. If unsure, leave a field out and say so in `description`.
- `sources` holds the pages you relied on (title and URL).
- Answer with one JSON object only, no other text.

## Output schema

```json
{{outputSchema}}
```
