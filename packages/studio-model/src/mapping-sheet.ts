import type { Project, SourceDataset, SourceField } from '@mms/mapping-core';
import type { Proposal, ProposalItem, ScoredItem } from './proposal.js';

/**
 * The mapping sheet: a copy of the template's Field List (one row per target field) with Table and Field columns
 * for the source. It is a separate Excel file the user edits and sends back. Names only, never data.
 * "Target Field" and "Sheet Name" are the key on the way back in; the grey columns are for information.
 */
export const MAPPING_SHEET_COLUMNS = [
  'Sheet Name',
  'Group Name',
  'Field Description',
  'Importance',
  'Type',
  'Length',
  'Decimal',
  'Target Field',
  'Table',
  'Field',
  'Kind',
  'Note',
  'Confidence',
  'Rationale',
] as const;

export const MAPPING_SHEET_HELP = [
  'Mapping sheet. Fill the Table and Field columns for each target field, then upload the file in the app (Map, Proposed mapping).',
  'Table and Field: the source table and field. For several source fields (for example a name from two fields) list them with commas in the same order: Table "LFA1, LFA1", Field "NAME1, NAME2".',
  'Kind (optional): direct, combine, constant, lookup or none. Left empty, one source means direct, several mean combine, no source means none.',
  'Note: anything the consultant should know (for example the rule, or a value mapping needed).',
  'Do not change Sheet Name or Target Field: they identify the row. Confidence and Rationale are for information and are not read back.',
];

type Row = Record<string, string | number>;

const targetName = (f: { displayName: string; technicalName?: string | undefined }): string =>
  f.technicalName ?? f.displayName;
const sourceName = (f: SourceField): string => f.technicalName ?? f.displayName;
const BAND_LABEL = { green: 'Green', yellow: 'Yellow', red: 'Red', na: 'No source' } as const;

/**
 * One row per target field. A proposal item fills Table, Field, Kind, Confidence and Rationale; where there is none,
 * the current mapping fills Table and Field; otherwise they stay empty for the user.
 */
export function mappingSheetRows(
  project: Project,
  proposal?: Proposal,
  scored: readonly ScoredItem[] = [],
): Row[] {
  const target = project.targetDefinition;
  if (!target) return [];
  const datasets = new Map<string, SourceDataset>(
    project.sourceDefinitions.flatMap((s) => s.datasets).map((d) => [d.id, d]),
  );
  const mappings = new Map(
    project.mappingDefinition.mappings.map((m) => [`${m.targetStructureId}/${m.targetFieldId}`, m]),
  );
  const items = new Map<string, ProposalItem>(
    (proposal?.items ?? []).map((i) => [`${i.sheet}.${i.field}`, i]),
  );
  const bands = new Map<string, ScoredItem>(scored.map((s) => [`${s.item.sheet}.${s.item.field}`, s]));
  const rows: Row[] = [];
  for (const st of target.structures) {
    for (const f of st.fields) {
      const key = `${st.displayName}.${targetName(f)}`;
      const item = items.get(key);
      const sc = bands.get(key);
      const m = mappings.get(`${st.id}/${f.id}`);
      let tables: string[] = [];
      let fields: string[] = [];
      let kind = '';
      let note = item?.note ?? '';
      if (item) {
        tables = item.sources.map((s) => s.table);
        fields = item.sources.map((s) => s.field);
        kind = item.kind;
      } else if (m) {
        const refs = m.sourceReferences.flatMap((r) => {
          const d = datasets.get(r.datasetId);
          const sf = d?.fields.find((x) => x.id === r.fieldId);
          return d && sf ? [{ table: d.name, field: sourceName(sf) }] : [];
        });
        tables = refs.map((r) => r.table);
        fields = refs.map((r) => r.field);
        kind = m.mappingType === 'direct' && refs.length <= 1 ? 'direct' : m.mappingType === 'direct' ? 'combine' : m.mappingType;
        note = `Already mapped in the app (${m.mappingType}).`;
      }
      rows.push({
        'Sheet Name': st.displayName,
        'Group Name': f.group ?? '',
        'Field Description': f.description ?? f.displayName,
        Importance: f.importance ?? (f.required ? 'mandatory' : ''),
        Type: f.nativeType ?? f.datatype,
        Length: f.length ?? '',
        Decimal: f.decimals ?? '',
        'Target Field': targetName(f),
        Table: tables.join(', '),
        Field: fields.join(', '),
        Kind: kind,
        Note: note,
        Confidence: sc ? BAND_LABEL[sc.band] : '',
        Rationale: item?.rationale ?? '',
      });
    }
  }
  return rows;
}

const norm = (s: string): string => s.replace(/\(.*?\)/g, '').replace(/[^a-z0-9]/gi, '').toLowerCase();
const KINDS = ['direct', 'combine', 'constant', 'lookup', 'none'] as const;
const list = (v: unknown): string[] =>
  String(v ?? '')
    .split(/[,;\n]/)
    .map((s) => s.trim())
    .filter((s) => s !== '');

export type SheetReadResult =
  | { ok: true; proposal: Proposal; rows: number; filled: number; warnings: string[] }
  | { ok: false; error: string };

/**
 * Reads an edited mapping sheet back into a proposal. Rows are matched to the target by Sheet Name and Target Field.
 * Rows with no Table, Field or Kind are left out (no answer). Problems are listed per row as warnings, never silently
 * dropped; a row that cannot be read is skipped with its reason.
 */
export function proposalFromSheetRows(
  rows: readonly Readonly<Record<string, unknown>>[],
  project: Project,
  at: string,
): SheetReadResult {
  const target = project.targetDefinition;
  if (!target) return { ok: false, error: 'Load the target first.' };
  const known = new Set(
    target.structures.flatMap((s) => s.fields.map((f) => `${s.displayName}.${targetName(f)}`)),
  );
  const items: ProposalItem[] = [];
  const warnings: string[] = [];
  let seenAny = false;
  rows.forEach((raw, i) => {
    const r: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(raw)) r[norm(k)] = v;
    const sheet = String(r['sheetname'] ?? '').trim();
    const field = String(r['targetfield'] ?? '').trim();
    if (sheet === '' || field === '') return;
    seenAny = true;
    const line = `Row ${i + 2} (${sheet}.${field})`;
    if (!known.has(`${sheet}.${field}`)) {
      warnings.push(`${line}: not a target field, skipped.`);
      return;
    }
    const tables = list(r['table']);
    const fields = list(r['field']);
    const kindText = String(r['kind'] ?? '').trim().toLowerCase();
    const note = String(r['note'] ?? '').trim();
    if (tables.length === 0 && fields.length === 0 && kindText === '') return;
    if (tables.length !== fields.length && !(tables.length === 1 && fields.length > 1)) {
      warnings.push(`${line}: ${tables.length} tables but ${fields.length} fields, skipped.`);
      return;
    }
    const sources = fields.map((f, n) => ({ table: tables.length === 1 ? tables[0]! : tables[n]!, field: f }));
    let kind: ProposalItem['kind'];
    if (kindText === '') kind = sources.length === 0 ? 'none' : sources.length === 1 ? 'direct' : 'combine';
    else if ((KINDS as readonly string[]).includes(kindText)) kind = kindText as ProposalItem['kind'];
    else {
      warnings.push(`${line}: Kind "${kindText}" is not one of ${KINDS.join(', ')}, skipped.`);
      return;
    }
    if (kind === 'direct' && sources.length !== 1) {
      warnings.push(`${line}: direct needs exactly one source, skipped.`);
      return;
    }
    if (kind === 'none' && sources.length > 0) {
      warnings.push(`${line}: Kind none but a source is given, skipped.`);
      return;
    }
    items.push({
      sheet,
      field,
      kind,
      sources,
      rationale: 'From the mapping sheet.',
      ...(note !== '' ? { note } : {}),
    });
  });
  if (!seenAny) {
    return { ok: false, error: 'This does not look like a mapping sheet. Expected the columns Sheet Name and Target Field.' };
  }
  return {
    ok: true,
    proposal: { origin: 'upload', createdAt: at, items },
    rows: rows.length,
    filled: items.length,
    warnings,
  };
}
