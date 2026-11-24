import { toStyledXlsx, type StyledColumn, type StyledSheet } from '@mms/file-export';
import type { Project } from '@mms/mapping-core';
import {
  MAPPING_SHEET_COLUMNS,
  MAPPING_SHEET_HELP,
  TABLE_PLAN_COLUMNS,
  mappingSheetLines,
  tablePlanToRows,
  type Proposal,
  type ScoredItem,
  type TablePlan,
} from '@mms/studio-model';

type Row = Record<string, string | number>;
const text = (rows: readonly Row[], header: readonly string[]): string[][] =>
  rows.map((r) => header.map((h) => String(r[h] ?? '')));

/**
 * The template's Field List columns first, in its order, then Table, Field and Comments. Table and Field take the
 * colour of the proposal's confidence; the user's own entries stay plain yellow.
 */
const MAPPING_COLUMNS: Record<(typeof MAPPING_SHEET_COLUMNS)[number], Omit<StyledColumn, 'header'>> = {
  'Sheet Name': { width: 24, kind: 'band' },
  'Group Name': { width: 18, kind: 'info' },
  'Field Description': { width: 38, kind: 'info' },
  Importance: { width: 18, kind: 'info' },
  Type: { width: 10, kind: 'info' },
  Length: { width: 8, kind: 'info' },
  Decimal: { width: 8, kind: 'info' },
  'SAP Structure': { width: 16, kind: 'info' },
  'SAP Field': { width: 30, kind: 'key' },
  Table: { width: 16, kind: 'input', tone: true },
  Field: { width: 22, kind: 'input', tone: true },
  Comments: { width: 60, kind: 'info' },
};

const TABLE_COLUMNS: Record<(typeof TABLE_PLAN_COLUMNS)[number], Omit<StyledColumn, 'header'>> = {
  Order: { width: 7, kind: 'info' },
  Category: { width: 14, kind: 'band' },
  Table: { width: 14, kind: 'key' },
  Description: { width: 40, kind: 'info' },
  Purpose: { width: 50, kind: 'info' },
  'Key Fields': { width: 30, kind: 'info' },
  'Fields to Extract': { width: 50, kind: 'info' },
  'Suggested Selection': { width: 40, kind: 'info' },
  'Join To': { width: 24, kind: 'info' },
  'Used By': { width: 40, kind: 'info' },
};

export function tablePlanSheet(plan: TablePlan, title = 'Source tables'): StyledSheet {
  const header = [...TABLE_PLAN_COLUMNS];
  return {
    name: 'Source tables',
    title,
    subtitle: `${plan.tables.length} tables. Extract them from the source system in this order. Created ${plan.createdAt.slice(0, 10)}.`,
    columns: header.map((h) => ({ header: h, ...TABLE_COLUMNS[h] })),
    rows: text(tablePlanToRows(plan), header),
  };
}

/** The table list as its own workbook. */
export function tablePlanWorkbook(plan: TablePlan, targetName: string) {
  return toStyledXlsx([tablePlanSheet(plan, `Extract table list: ${targetName}`)]);
}

/** The mapping sheet: a copy of the Field List with Table and Field to fill, a Read me, and the table list. */
export function mappingSheetWorkbook(
  project: Project,
  proposal: Proposal | undefined,
  scored: readonly ScoredItem[],
  plan: TablePlan | undefined,
) {
  const header = [...MAPPING_SHEET_COLUMNS];
  const lines = mappingSheetLines(project, proposal, scored);
  const name = project.targetDefinition?.name ?? project.name;
  const sheets: StyledSheet[] = [
    {
      name: 'Mapping',
      title: `Mapping sheet: ${name}`,
      subtitle: 'Fill Table and Field for each target field. Keep Sheet Name and SAP Field as they are. Upload the file back in Map.',
      columns: header.map((h) => ({ header: h, ...MAPPING_COLUMNS[h] })),
      rows: text(lines.map((l) => l.row), header),
      tones: lines.map((l) => l.tone),
    },
    {
      name: 'Read me',
      title: 'How to use this sheet',
      columns: [{ header: 'Steps', width: 120, kind: 'info' }],
      rows: MAPPING_SHEET_HELP.map((t) => [t]),
    },
  ];
  if (plan) sheets.push(tablePlanSheet(plan));
  return toStyledXlsx(sheets);
}
