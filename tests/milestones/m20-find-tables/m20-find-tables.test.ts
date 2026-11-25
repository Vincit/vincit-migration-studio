import { describe, expect, it } from 'vitest';
import {
  STAGES,
  buildFindTablesRequest,
  createStudioState,
  decodeWorkspace,
  encodeWorkspace,
  missingTables,
  parseTablePlanJson,
  reduce,
  stageStatuses,
  tablePlanFromClaude,
  tablePlanFromRows,
  tablePlanToRows,
  type TablePlan,
} from '@mms/studio-model';
import { buildPayload } from '@mms/ai-harness';

const AT = '2026-11-24T10:00:00.000Z';
const fresh = () => createStudioState({ id: 'p1', name: 'Assets', businessEntity: 'Fixed Asset', at: AT });

// Rows shaped like the user's ECC_Extract_Table_List.xlsx (headers include brackets and "Mapping Sheets Used").
const sheetRows = [
  {
    Order: 1,
    Category: 'Master',
    'ECC Table': 'ANLA',
    Description: 'Asset master record segment',
    Purpose: 'Core asset data',
    'Key Fields': 'MANDT, BUKRS, ANLN1, ANLN2',
    'Fields to Extract (SE16N)': 'BUKRS, ANLN1, ANLN2, ANLKL',
    'Suggested Selection': 'BUKRS of FI, SE, DK',
    'Join To': 'ANLB, ANLZ',
    'Mapping Sheets Used': 'General, Origin',
  },
  { Order: 2, 'ECC Table': 'ANLZ', Description: 'Allocations', 'Key Fields': 'BUKRS', 'Fields to Extract (SE16N)': 'BUKRS, KOSTL' },
  { Order: 3, 'ECC Table': '' },
];

describe('M20 stage order', () => {
  it('M20-01 order: Target, Tables, Structure (M29), Sources, Map, Test, Ready', () => {
    expect([...STAGES]).toEqual(['target', 'tables', 'structure', 'sources', 'map', 'test', 'ready']);
  });

  it('M20-02 Tables status: not started, proposed needs a look, accepted counts tables still to load', () => {
    let s = fresh();
    expect(stageStatuses(s).tables.state).toBe('notStarted');
    const r = tablePlanFromRows(sheetRows, AT);
    if (!r.ok) throw new Error(r.error);
    s = reduce(s, { type: 'tablePlanSet', plan: r.plan });
    expect(stageStatuses(s).tables.state).toBe('attention');
    s = reduce(s, { type: 'tablePlanAccepted' });
    const st = stageStatuses(s).tables;
    expect(st.state).toBe('complete');
    expect(st.summary).toBe('2 tables, 2 still to load');
  });

  it('M20-03 Tables never blocks Ready (projects made without it stay valid)', () => {
    expect(stageStatuses(fresh()).ready.summary).not.toContain('tables');
  });
});

describe('M20 table list file', () => {
  it('M20-04 reads the sample sheet shape: loose headers, blank rows skipped, Mapping Sheets Used as Used By', () => {
    const r = tablePlanFromRows(sheetRows, AT);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.origin).toBe('upload');
    expect(r.plan.tables.map((t) => t.table)).toEqual(['ANLA', 'ANLZ']);
    expect(r.plan.tables[0]).toMatchObject({
      keyFields: ['MANDT', 'BUKRS', 'ANLN1', 'ANLN2'],
      fieldsToExtract: ['BUKRS', 'ANLN1', 'ANLN2', 'ANLKL'],
      joinTo: ['ANLB', 'ANLZ'],
      usedBy: ['General', 'Origin'],
      selection: 'BUKRS of FI, SE, DK',
    });
  });

  it('M20-05 a sheet without a table column gives a clear error', () => {
    const r = tablePlanFromRows([{ Foo: 'x' }], AT);
    expect(r.ok).toBe(false);
  });

  it('M20-06 Excel rows read back to the same tables (download then upload round trip)', () => {
    const r = tablePlanFromRows(sheetRows, AT);
    if (!r.ok) throw new Error(r.error);
    const back = tablePlanFromRows(tablePlanToRows(r.plan), AT);
    expect(back.ok && back.plan.tables).toEqual(r.plan.tables);
  });

  it('M20-07 JSON round trip, and invalid JSON is refused', () => {
    const r = tablePlanFromRows(sheetRows, AT);
    if (!r.ok) throw new Error(r.error);
    const back = parseTablePlanJson(JSON.stringify(r.plan));
    expect(back.ok && back.plan).toEqual(r.plan);
    expect(parseTablePlanJson('{nope').ok).toBe(false);
    expect(parseTablePlanJson('{"tables":5}').ok).toBe(false);
  });

  it('M20-08 missingTables ignores case', () => {
    const r = tablePlanFromRows(sheetRows, AT);
    if (!r.ok) throw new Error(r.error);
    expect(missingTables(r.plan, ['anla'])).toEqual(['ANLZ']);
  });
});

describe('M20 save and load', () => {
  const plan: TablePlan = {
    origin: 'claude',
    status: 'accepted',
    createdAt: AT,
    tables: [
      { table: 'ANLA', description: 'x', keyFields: ['BUKRS'], fieldsToExtract: ['BUKRS'], joinTo: [], usedBy: ['General'], sources: [{ title: 'SAP Help', url: 'https://help.sap.com/' }] },
    ],
  };

  it('M20-09 the table list is saved with the project and loads back', () => {
    const s = reduce(fresh(), { type: 'tablePlanSet', plan });
    const text = encodeWorkspace({ project: s.project, snapshots: [], dictionary: undefined, tablePlan: s.tablePlan, savedAt: AT });
    const back = decodeWorkspace(text);
    expect(back.ok && back.value.tablePlan).toEqual(plan);
    if (back.ok) expect(reduce(fresh(), { type: 'workspaceLoaded', workspace: back.value }).tablePlan).toEqual(plan);
  });

  it('M20-10 a project saved without a table list still loads', () => {
    const s = fresh();
    const text = encodeWorkspace({ project: s.project, snapshots: [], dictionary: undefined, savedAt: AT });
    const back = decodeWorkspace(text);
    expect(back.ok).toBe(true);
    if (back.ok) expect(back.value.tablePlan).toBeUndefined();
  });
});

describe('M20 Claude request and answer', () => {
  const target = {
    name: 'FIXED_ASST_M',
    structures: [
      { displayName: 'General', fields: [{ displayName: 'Asset class', technicalName: 'ASSET_CLASS', datatype: 'string', length: 8, required: true }] },
      { displayName: 'Empty', fields: [] },
    ],
  };

  it('M20-11 the request is structure only, empty structures dropped, and passes the harness payload check', () => {
    const req = buildFindTablesRequest(target, { entity: 'Fixed Asset', system: 'SAP ECC 6.0', scope: ' Nordics ' });
    expect(req.target.sheets).toHaveLength(1);
    expect(req.scope).toBe('Nordics');
    expect(req.target.sheets[0]!.fields[0]).toEqual({ name: 'ASSET_CLASS', type: 'string', length: 8, required: true });
    expect(buildPayload('find-source-tables', req).ok).toBe(true);
  });

  it('M20-12 a valid Claude answer becomes a proposed plan; an unexpected one is refused', () => {
    const ok = tablePlanFromClaude(
      { tables: [{ table: 'ANLA', description: 'd', keyFields: [], fieldsToExtract: [], joinTo: [], usedBy: ['General'], sources: [] }] },
      AT,
    );
    expect(ok.ok && ok.plan).toMatchObject({ origin: 'claude', status: 'proposed' });
    expect(tablePlanFromClaude({ tables: [{ table: 'ANLA', extra: 1 }] }, AT).ok).toBe(false);
  });
});
