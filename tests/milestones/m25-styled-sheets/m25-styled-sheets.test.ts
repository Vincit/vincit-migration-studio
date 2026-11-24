import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { toStyledXlsx, type StyledSheet } from '@mms/file-export';
import { importXlsx } from '@mms/file-import';

const sheet = (): StyledSheet => ({
  name: 'Mapping',
  title: 'Mapping sheet: FIXED_ASST_M',
  subtitle: 'Fill the yellow columns.',
  columns: [
    { header: 'Sheet Name', width: 24, kind: 'band' },
    { header: 'Target Field', width: 22, kind: 'key' },
    { header: 'Table', width: 18, kind: 'input' },
    { header: 'Confidence', width: 12, kind: 'confidence' },
    { header: 'Rationale', width: 50, kind: 'info' },
  ],
  rows: [
    ['General', 'ANLN1', 'ANLA', 'Green', 'Same meaning & <ok>'],
    ['General', 'ANLKL', 'ANLA', 'Yellow', ''],
    ['Valuation', 'AFASL', '', 'Red', ''],
    ['Valuation', 'XYZ', '', 'No source', ''],
  ],
});

const parts = (bytes: Uint8Array) => Object.fromEntries(Object.entries(unzipSync(bytes)).map(([k, v]) => [k, strFromU8(v)]));

describe('M25 styled workbook', () => {
  it('M25-01 writes a workbook with the template look: title band, header, widths, frozen header, filter', () => {
    const r = toStyledXlsx([sheet()]);
    if (!r.ok) throw new Error('xlsx');
    const p = parts(r.value.bytes);
    expect(p['xl/styles.xml']).toContain('FF427CAC');
    const ws = p['xl/worksheets/sheet1.xml']!;
    expect(ws).toContain('state="frozen"');
    expect(ws).toContain('ySplit="3"');
    expect(ws).toContain('<autoFilter ref="A3:E7"/>');
    expect(ws).toContain('<mergeCell ref="A1:E1"/>');
    expect(ws).toContain('width="50"');
  });

  it('M25-02 columns are coloured by kind and confidence cells by their text', () => {
    const r = toStyledXlsx([sheet()]);
    if (!r.ok) throw new Error('xlsx');
    const ws = parts(r.value.bytes)['xl/worksheets/sheet1.xml']!;
    const styleOf = (ref: string): string => new RegExp(`<c r="${ref}" s="(\\d+)"`).exec(ws)![1]!;
    expect(styleOf('A4')).toBe('11'); // band
    expect(styleOf('B4')).toBe('6'); // key
    expect(styleOf('C4')).toBe('5'); // input
    expect(styleOf('C3')).toBe('12'); // input header
    expect(styleOf('A3')).toBe('1'); // header
    expect(styleOf('D4')).toBe('7'); // green
    expect(styleOf('D5')).toBe('8'); // yellow
    expect(styleOf('D6')).toBe('9'); // red
    expect(styleOf('D7')).toBe('10'); // no source
  });

  it('M25-03 reads back with the header on row 3, and text with & and < is kept', () => {
    const r = toStyledXlsx([sheet()]);
    if (!r.ok) throw new Error('xlsx');
    const imp = importXlsx(r.value.bytes, { fileName: 'x.xlsx', headerRow: 3 });
    if (!imp.ok) throw new Error('import');
    const ds = imp.value.source.datasets[0]!;
    expect(ds.fields.map((f) => f.displayName)).toEqual(['Sheet Name', 'Target Field', 'Table', 'Confidence', 'Rationale']);
    const rows = imp.value.rows[0]!.rows;
    expect(rows).toHaveLength(4);
    expect(rows[0]![4]).toBe('Same meaning & <ok>');
  });

  it('M25-04 several sheets, unique names, and no sheets is refused', () => {
    const r = toStyledXlsx([sheet(), { ...sheet(), name: 'Mapping' }]);
    expect(r.ok && r.value.sheetNames).toEqual(['Mapping', 'Mapping (2)']);
    expect(toStyledXlsx([]).ok).toBe(false);
  });

  it('M25-06 columns with tone take the row tone (green, yellow, red, grey); rows without a tone keep the input colour', () => {
    const sh: StyledSheet = {
      name: 'Mapping',
      columns: [
        { header: 'SAP Field', width: 20, kind: 'key' },
        { header: 'Table', width: 14, kind: 'input', tone: true },
        { header: 'Comments', width: 40, kind: 'info' },
      ],
      rows: [['A', 'ANLA', 'x'], ['B', 'ANLB', 'x'], ['C', '', 'x'], ['D', 'ANLC', 'x'], ['E', 'ANLD', 'x']],
      tones: ['green', 'yellow', 'red', 'grey', ''],
    };
    const r = toStyledXlsx([sh]);
    if (!r.ok) throw new Error('xlsx');
    const ws = parts(r.value.bytes)['xl/worksheets/sheet1.xml']!;
    const styleOf = (ref: string): string => new RegExp(`<c r="${ref}" s="(\\d+)"`).exec(ws)![1]!;
    expect([styleOf('B2'), styleOf('B3'), styleOf('B4'), styleOf('B5'), styleOf('B6')]).toEqual(['7', '8', '9', '10', '5']);
    expect(styleOf('C2')).toBe('4');
  });

  it('M25-05 a sheet without a title has its header on row 1', () => {
    const plain: StyledSheet = { name: 'Mapping', columns: sheet().columns, rows: sheet().rows };
    const r = toStyledXlsx([plain]);
    if (!r.ok) throw new Error('xlsx');
    const ws = parts(r.value.bytes)['xl/worksheets/sheet1.xml']!;
    expect(ws).toContain('ySplit="1"');
    expect(ws).not.toContain('<mergeCells');
  });
});
