import { describe, expect, it } from 'vitest';
import { toXlsx } from '@mms/file-export';
import {
  detectDictionaryColumns,
  dictionaryGridFromBytes,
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

const xlsx = (sheets: Parameters<typeof toXlsx>[0]): Uint8Array => {
  const r = toXlsx(sheets);
  if (!r.ok) throw new Error('xlsx');
  return r.value.bytes;
};
const text = (s: string): Uint8Array => new TextEncoder().encode(s);

describe('M29 reading a structure file', () => {
  it('M29-08 the xlsx sheet with a Table and a Field header is chosen, even with a title row above it', () => {
    const bytes = xlsx([
      { name: 'Notes', header: ['Read me'], rows: [['nothing here']] },
      {
        name: 'Structure',
        header: ['Structure export', ''],
        rows: [['TABNAME', 'FIELDNAME'], ['ANLA', 'BUKRS'], ['ANLA', 'ANLN1']],
      },
    ]);
    const r = dictionaryGridFromBytes('s.xlsx', bytes);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.sheet).toBe('Structure');
      expect(r.value.rows[0]).toEqual(['TABNAME', 'FIELDNAME']);
      expect(r.value.rows).toHaveLength(3);
    }
  });

  it('M29-09 a csv gives the same kind of rows', () => {
    const r = dictionaryGridFromBytes('s.csv', text('Table,Field,Description\nANLA,BUKRS,Company Code\n'));
    expect(r.ok && r.value.rows).toEqual([['Table', 'Field', 'Description'], ['ANLA', 'BUKRS', 'Company Code']]);
  });

  it('M29-10 a file with no Table and Field headers is refused and names what it found', () => {
    const r = dictionaryGridFromBytes('s.csv', text('Foo,Bar\n1,2\n'));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues[0]!.message).toContain('Foo, Bar');
    const x = dictionaryGridFromBytes('s.xlsx', xlsx([{ name: 'A', header: ['Foo', 'Bar'], rows: [['1', '2']] }]));
    expect(x.ok).toBe(false);
    if (!x.ok) expect(x.issues[0]!.message).toContain('Foo, Bar');
  });

  it('M29-11 another file type is refused and says which are supported', () => {
    const r = dictionaryGridFromBytes('s.txt', text('a'));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues[0]!.message).toMatch(/\.xlsx.*\.csv/);
  });
});
