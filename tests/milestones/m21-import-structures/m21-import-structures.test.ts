import { describe, expect, it } from 'vitest';
import { importCsv, importFieldDictionary, importTextDictionary } from '@mms/file-import';
import {
  applyDescriptions,
  createStudioState,
  descriptionEditsFromTexts,
  reduce,
  tablePlanFromRows,
  verifyTablePlan,
  type StudioState,
  type TablePlan,
} from '@mms/studio-model';

const AT = '2026-11-24T10:00:00.000Z';

const plan = (): TablePlan => {
  const r = tablePlanFromRows(
    [
      { 'ECC Table': 'ANLA', Description: 'Asset', 'Key Fields': 'BUKRS, ANLN1', 'Fields to Extract': 'BUKRS, ANLN1, ANLKL, NOPE' },
      { 'ECC Table': 'ANLZ', Description: 'Alloc', 'Key Fields': 'BUKRS', 'Fields to Extract': 'BUKRS, KOSTL' },
    ],
    AT,
  );
  if (!r.ok) throw new Error(r.error);
  return r.plan;
};

function withSource(state: StudioState, name: string, text: string): StudioState {
  const r = importCsv(text, { fileName: `${name}.csv` });
  if (!r.ok) throw new Error('import');
  return reduce(state, { type: 'sourceAdded', imported: r.value, at: AT });
}
const fresh = () => createStudioState({ id: 'p', name: 'Assets', businessEntity: 'Fixed Asset', at: AT });

describe('M21 description exports (DD02T, DD03T)', () => {
  it('M21-01 reads DD03T field texts, English wins over other languages', () => {
    const r = importTextDictionary(
      ['TABNAME,FIELDNAME,DDLANGUAGE,DDTEXT', 'ANLA,ANLKL,D,Anlagenklasse', 'ANLA,ANLKL,E,Asset class', 'ANLA,BUKRS,E,Company code'].join('\n'),
    );
    expect(r.ok && r.value.fields).toEqual({ 'ANLA.ANLKL': 'Asset class', 'ANLA.BUKRS': 'Company code' });
  });

  it('M21-02 reads DD02T table texts (no FIELDNAME column)', () => {
    const r = importTextDictionary('TABNAME,DDTEXT\nANLA,Asset master record segment');
    expect(r.ok && r.value.tables).toEqual({ ANLA: 'Asset master record segment' });
  });

  it('M21-03 a file without TABNAME and DDTEXT is refused with a clear message', () => {
    const r = importTextDictionary('A,B\n1,2');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toContain('TABNAME');
  });

  it('M21-04 texts become descriptions on the tables and fields that are loaded, others are ignored', () => {
    const s = withSource(fresh(), 'ANLA', 'BUKRS,ANLKL\n1000,X');
    const t = importTextDictionary('TABNAME,FIELDNAME,DDTEXT\nANLA,ANLKL,Asset class\nANLZ,KOSTL,Cost center');
    if (!t.ok) throw new Error(t.message);
    const { edits, tables, fields } = descriptionEditsFromTexts(s.project, t.value);
    expect([tables, fields]).toEqual([0, 1]);
    const p = applyDescriptions(s.project, edits, AT);
    const fld = p.sourceDefinitions[0]!.datasets[0]!.fields.find((f) => f.displayName === 'ANLKL');
    expect(fld?.description).toBe('Asset class');
  });
});

describe('M21 verify proposed fields against real structures', () => {
  it('M21-05 no structure yet: fields are unchecked, not wrong', () => {
    const c = verifyTablePlan(plan(), fresh().project);
    expect(c[0]).toMatchObject({ structure: 'none', loaded: false, verified: [], missing: [] });
    expect(c[0]!.fields['ANLKL']).toBe('unchecked');
  });

  it('M21-06 a header-only file verifies fields and names the one that is not in the table', () => {
    const s = withSource(fresh(), 'ANLA', 'BUKRS,ANLN1,ANLKL\n');
    const c = verifyTablePlan(plan(), s.project);
    expect(c[0]).toMatchObject({ structure: 'file', loaded: true, verified: ['BUKRS', 'ANLN1', 'ANLKL'], missing: ['NOPE'] });
    expect(c[1]).toMatchObject({ structure: 'none', loaded: false });
  });

  it('M21-07 the DD03L dictionary verifies a table that is not loaded yet, and wins over file headers', () => {
    const d = importFieldDictionary(
      ['TABNAME,FIELDNAME,AS4LOCAL,AS4VERS,POSITION,KEYFLAG,MANDATORY,ROLLNAME,CHECKTABLE,ADMINFIELD,INTTYPE,INTLEN,REFTABLE', 'ANLZ,BUKRS,A,0,1,X,,BUKRS,T001,0,C,4,', 'ANLZ,KOSTL,A,0,2,,,KOSTL,CSKS,0,C,10,'].join('\n'),
    );
    if (!d.ok) throw new Error('dict');
    const c = verifyTablePlan(plan(), fresh().project, d.value.dictionary);
    expect(c[1]).toMatchObject({ structure: 'dictionary', loaded: false, verified: ['BUKRS', 'KOSTL'], missing: [] });
  });

  it('M21-08 matching ignores case', () => {
    const s = withSource(fresh(), 'anla', 'bukrs,anln1\n');
    const c = verifyTablePlan(plan(), s.project);
    expect(c[0]!.verified).toEqual(['BUKRS', 'ANLN1']);
  });
});
