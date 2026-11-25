import { describe, expect, it } from 'vitest';
import {
  detectDictionaryColumns,
  importFieldDictionary,
  importFieldDictionaryRows,
} from '@mms/file-import';

const entries = (r: ReturnType<typeof importFieldDictionaryRows>) => (r.ok ? r.value.dictionary.entries : []);

describe('M29 dictionary columns and the richer file', () => {
  it('M29-01 aliases are found', () => {
    const r = detectDictionaryColumns(['Table Name', 'Column', 'Text', 'Data Type', 'Length', 'Decimals', 'Key']);
    expect(r.columns).toEqual({
      table: 'Table Name',
      field: 'Column',
      description: 'Text',
      typeName: 'Data Type',
      userLength: 'Length',
      decimals: 'Decimals',
      key: 'Key',
    });
    expect(r.missing).toEqual([]);
  });

  it('M29-02 the richer file gives description, user-facing length, decimals, type name, key and check table', () => {
    const r = importFieldDictionaryRows([
      ['TABNAME', 'FIELDNAME', 'POSITION', 'KEYFLAG', 'CHECKTABLE', 'INTLEN', 'DATATYPE', 'LENG', 'DECIMALS', 'DDTEXT'],
      ['ANLA', 'ANLN1', '0003', 'X', 'ANLH', '000024', 'CHAR', '000012', '000000', 'Main Asset Number'],
    ]);
    expect(entries(r)[0]).toMatchObject({
      table: 'ANLA',
      field: 'ANLN1',
      description: 'Main Asset Number',
      length: 12,
      decimals: 0,
      typeName: 'CHAR',
      isKey: true,
      checkTable: 'ANLH',
    });
  });

  it('M29-03 with only the internal length that one is used and there is no description', () => {
    const r = importFieldDictionaryRows([
      ['TABNAME', 'FIELDNAME', 'INTLEN'],
      ['ANLA', 'ANLN1', '000024'],
    ]);
    const e = entries(r)[0]!;
    expect(e.length).toBe(24);
    expect(e.description).toBeUndefined();
  });

  it('M29-04 include placeholders and blank rows add no entry', () => {
    const r = importFieldDictionaryRows([
      ['TABNAME', 'FIELDNAME'],
      ['ANLA', '.INCLUDE'],
      ['', ''],
      ['ANLA', 'BUKRS'],
    ]);
    expect(entries(r).map((e) => e.field)).toEqual(['BUKRS']);
  });

  it('M29-05 two columns are enough', () => {
    const r = importFieldDictionaryRows([['Table', 'Field'], ['T001', 'BUKRS']]);
    expect(entries(r)).toHaveLength(1);
    expect(entries(r)[0]).toMatchObject({ table: 'T001', field: 'BUKRS' });
  });

  it('M29-06 no Table column is refused', () => {
    const r = importFieldDictionaryRows([['Foo', 'Bar'], ['1', '2']]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues[0]!.code).toBe('DICT_COLUMN_MISSING');
  });

  it('M29-07 the old text import gives the same length as before', () => {
    const r = importFieldDictionary('TABNAME,FIELDNAME,INTLEN\nANLA,ANLN1,000024\n');
    expect(r.ok && r.value.dictionary.entries[0]!.length).toBe(24);
  });
});
