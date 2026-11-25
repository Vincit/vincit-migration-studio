import { describe, expect, it } from 'vitest';
import { importFieldDictionaryRows, sourceFromDictionary, type FieldDictionary } from '@mms/file-import';

const dict = (rows: string[][]): FieldDictionary => {
  const r = importFieldDictionaryRows([['Table', 'Field', 'Position', 'Key', 'Length', 'Description'], ...rows]);
  if (!r.ok) throw new Error('dict');
  return r.value.dictionary;
};

describe('M30 source datasets from structure', () => {
  const d = dict([
    ['ANLA', 'ANLN1', '3', 'X', '12', 'Main Asset Number'],
    ['ANLA', 'BUKRS', '2', 'X', '4', 'Company Code'],
    ['T001', 'BUKRS', '1', 'X', '4', 'Company Code'],
  ]);

  it('M30-01 one dataset per table, fields in position order, with descriptions, key and length, and no rows', () => {
    const r = sourceFromDictionary(d);
    expect(r.rows).toEqual([]);
    expect(r.source.id).toBe('src-source-structure');
    const anla = r.source.datasets.find((x) => x.name === 'ANLA')!;
    expect(anla.id).toBe('ds-struct-ANLA');
    expect(anla.fields.map((f) => f.technicalName)).toEqual(['BUKRS', 'ANLN1']);
    expect(anla.fields[1]).toMatchObject({ id: 'f-struct-ANLA-2', description: 'Main Asset Number', isKey: true, length: 12 });
    expect(r.source.datasets).toHaveLength(2);
  });

  it('M30-02 a table list limits the datasets, ignoring case', () => {
    const r = sourceFromDictionary(d, ['anla']);
    expect(r.source.datasets.map((x) => x.name)).toEqual(['ANLA']);
  });

  it('M30-03 a listed table that is not in the dictionary gives no dataset', () => {
    const r = sourceFromDictionary(d, ['ANLA', 'MARA']);
    expect(r.source.datasets.map((x) => x.name)).toEqual(['ANLA']);
  });

  it('M30-04 a field name used twice stays two fields with distinct ids', () => {
    const r = sourceFromDictionary(dict([['X1', 'F', '1', '', '', ''], ['X1', 'F', '2', '', '', '']]));
    const ids = r.source.datasets[0]!.fields.map((f) => f.id);
    expect(new Set(ids).size).toBe(2);
  });
});
