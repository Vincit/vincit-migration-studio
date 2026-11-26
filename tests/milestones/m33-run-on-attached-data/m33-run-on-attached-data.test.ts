import { describe, expect, it } from 'vitest';
import { importCsv, sourceFromDictionary, importFieldDictionaryRows } from '@mms/file-import';
import { autoImportTarget, createStudioState, draftToMapping, mappedDatasetsWithoutData, reduce, type StudioState } from '@mms/studio-model';

const AT = '2026-11-26T12:00:00.000Z';
const csv = (fileName: string, text: string) => {
  const r = importCsv(text, { fileName });
  if (!r.ok) throw new Error('csv');
  return r.value;
};

function mapped(): StudioState {
  const t = autoImportTarget(
    { name: 't.csv', content: 'Structure,Field,Type,Length,Importance,Key\nGeneral,A,Text,4,mandatory,X\nGeneral,B,Text,4,,' },
    'X',
  );
  if (!t.ok) throw new Error('t');
  let s = reduce(createStudioState({ id: 'p', name: 'A', businessEntity: 'X', at: AT }), { type: 'targetLoaded', target: t.value.target, at: AT });
  const d = importFieldDictionaryRows([['Table', 'Field', 'Position'], ['T1', 'A', '1'], ['T2', 'B', '1']]);
  if (!d.ok) throw new Error('d');
  s = reduce(s, { type: 'sourceAdded', imported: sourceFromDictionary(d.value.dictionary), at: AT });
  const st = s.project.targetDefinition!.structures[0]!;
  const ds = (n: string) => s.project.sourceDefinitions[0]!.datasets.find((x) => x.name === n)!;
  for (const [tf, tn] of [['A', 'T1'], ['B', 'T2']] as const) {
    const target = st.fields.find((f) => f.displayName === tf)!;
    const r = draftToMapping(s.project, st.id, target.id, {
      type: 'direct',
      source: { datasetId: ds(tn).id, fieldId: ds(tn).fields[0]!.id },
    });
    if (!r.ok) throw new Error(r.problems.join());
    s = reduce(s, { type: 'mappingSaved', mapping: r.mapping, at: AT });
  }
  return s;
}

describe('M33 run on attached data', () => {
  it('M33-01 tables a mapping reads that have no rows are listed, and only those', () => {
    const s = mapped();
    expect(mappedDatasetsWithoutData(s).map((d) => d.name)).toEqual(['T1', 'T2']);
    const one = reduce(s, { type: 'filesAttached', imported: csv('T1.csv', 'A\n1\n'), at: AT });
    expect(mappedDatasetsWithoutData(one).map((d) => d.name)).toEqual(['T2']);
  });

  it('M33-02 a table no mapping reads is not listed', () => {
    const s = mapped();
    const extra = reduce(s, { type: 'sourceAdded', imported: csv('Z.csv', 'Q\n1\n'), at: AT });
    // Z has rows anyway; drop its rows to see that an unused empty table stays out of the list
    const noRows = { ...extra, data: Object.fromEntries(Object.entries(extra.data).filter(([id]) => id !== 'ds-Z')) };
    expect(mappedDatasetsWithoutData(noRows).map((d) => d.name)).not.toContain('Z');
  });
});

describe('M33 joins follow the attached data', () => {
  const withKey = (): StudioState => {
    const d = importFieldDictionaryRows([['Table', 'Field', 'Position', 'Key'], ['H', 'DOCNO', '1', 'X'], ['H', 'TXT', '2', ''], ['L', 'DOCNO', '1', 'X'], ['L', 'ITEM', '2', 'X']]);
    if (!d.ok) throw new Error('d');
    return reduce(createStudioState({ id: 'p', name: 'A', businessEntity: 'X', at: AT }), { type: 'sourceAdded', imported: sourceFromDictionary(d.value.dictionary), at: AT });
  };

  it('M33-03 attaching rows refreshes the join suggestions, which use the values', () => {
    const before = withKey();
    let s = reduce(before, { type: 'filesAttached', imported: csv('H.csv', 'DOCNO,TXT\n1,a\n2,b\n3,c\n'), at: AT });
    s = reduce(s, { type: 'filesAttached', imported: csv('L.csv', 'DOCNO,ITEM\n1,10\n1,20\n2,10\n'), at: AT });
    const rel = s.project.mappingDefinition.relationships;
    expect(rel.length).toBeGreaterThan(0);
    const id = rel[0]!.id;
    expect(s.suggestionNotes[id]!.evidence.join(' ')).toMatch(/value|match|overlap|row/i);
    expect(before.suggestionNotes[id]?.evidence.join(' ') ?? '').not.toBe(s.suggestionNotes[id]!.evidence.join(' '));
  });
});
