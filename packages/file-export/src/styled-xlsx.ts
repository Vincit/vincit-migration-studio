import { strToU8, zipSync } from 'fflate';
import type { Diagnostic, Result } from '@mms/mapping-core';
import { sheetName, type XlsxOutput } from './xlsx.js';

/**
 * A styled workbook for sheets people work in: a title band, a header row, wide wrapped columns, a frozen header,
 * a filter, and a colour per kind of column so it is clear where to type. Same look as the SAP migration template
 * (blue title band, bordered header). Every value is stored as text.
 */
export type ColumnKind =
  /** The sheet name or group: bold on pale blue. */
  | 'band'
  /** Read-only information: plain. */
  | 'info'
  /** Where the user types: pale yellow with an amber header. */
  | 'input'
  /** The key that identifies a row: grey and bold. */
  | 'key'
  /** Green, yellow, red or grey from the text (Green, Yellow, Red, No source). */
  | 'confidence';

export interface StyledColumn {
  header: string;
  /** Width in characters. */
  width: number;
  kind: ColumnKind;
  /** The cells take the row's tone (green, yellow, red or grey) when it has one. */
  tone?: boolean;
}

export interface StyledSheet {
  name: string;
  /** Title band above the header (row 1). Leave out for a plain header at row 1. */
  title?: string;
  /** A small line under the title (row 2). */
  subtitle?: string;
  columns: readonly StyledColumn[];
  rows: readonly (readonly string[])[];
  /** One tone per row: green, yellow, red, grey or empty. Used by columns that have `tone`. */
  tones?: readonly string[];
}

// Style ids, in the order of cellXfs below.
const S = {
  text: 0,
  header: 1,
  title: 2,
  subtitle: 3,
  info: 4,
  input: 5,
  key: 6,
  green: 7,
  yellow: 8,
  red: 9,
  grey: 10,
  band: 11,
  inputHeader: 12,
} as const;

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="9">
<font><sz val="11"/><name val="Calibri"/></font>
<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
<font><b/><i/><sz val="20"/><color rgb="FFFFFFFF"/><name val="Arial"/></font>
<font><sz val="9"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
<font><b/><sz val="11"/><name val="Calibri"/></font>
<font><b/><sz val="11"/><color rgb="FF0E700E"/><name val="Calibri"/></font>
<font><b/><sz val="11"/><color rgb="FF7A5A00"/><name val="Calibri"/></font>
<font><b/><sz val="11"/><color rgb="FFA4262C"/><name val="Calibri"/></font>
<font><sz val="11"/><color rgb="FF605E5C"/><name val="Calibri"/></font>
</fonts>
<fills count="11">
<fill><patternFill patternType="none"/></fill>
<fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FF427CAC"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFFFF9DB"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFF3F3F3"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFDFF6DD"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFFFF4CE"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFFDE7E9"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFEDEBE9"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFE7EEF5"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFF2C94C"/><bgColor indexed="64"/></patternFill></fill>
</fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FFBFBFBF"/></left><right style="thin"><color rgb="FFBFBFBF"/></right><top style="thin"><color rgb="FFBFBFBF"/></top><bottom style="thin"><color rgb="FFBFBFBF"/></bottom><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="13">
<xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="49" fontId="1" fillId="2" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="top" wrapText="1"/></xf>
<xf numFmtId="49" fontId="2" fillId="2" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
<xf numFmtId="49" fontId="3" fillId="2" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
<xf numFmtId="49" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="top" wrapText="1"/></xf>
<xf numFmtId="49" fontId="0" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="top" wrapText="1"/></xf>
<xf numFmtId="49" fontId="4" fillId="4" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="top" wrapText="1"/></xf>
<xf numFmtId="49" fontId="5" fillId="5" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="top"/></xf>
<xf numFmtId="49" fontId="6" fillId="6" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="top"/></xf>
<xf numFmtId="49" fontId="7" fillId="7" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="top"/></xf>
<xf numFmtId="49" fontId="8" fillId="8" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="top"/></xf>
<xf numFmtId="49" fontId="4" fillId="9" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="top" wrapText="1"/></xf>
<xf numFmtId="49" fontId="4" fillId="10" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="top" wrapText="1"/></xf>
</cellXfs>
</styleSheet>`;

const col = (i: number): string => {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26))
    s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
};

// eslint-disable-next-line no-control-regex
const INVALID_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g;
const esc = (t: string): string =>
  t
    .replace(INVALID_XML, '�')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

const cell = (ref: string, text: string, style: number): string =>
  `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${esc(text)}</t></is></c>`;

function confidenceStyle(text: string): number {
  const t = text.trim().toLowerCase();
  return t === 'green' ? S.green : t === 'yellow' ? S.yellow : t === 'red' ? S.red : t === '' ? S.info : S.grey;
}

function bodyStyle(kind: ColumnKind, text: string, tone?: string): number {
  if (tone) return confidenceStyle(tone);
  switch (kind) {
    case 'band':
      return S.band;
    case 'input':
      return S.input;
    case 'key':
      return S.key;
    case 'confidence':
      return confidenceStyle(text);
    default:
      return S.info;
  }
}

export function toStyledXlsx(sheets: readonly StyledSheet[]): Result<XlsxOutput> {
  if (sheets.length === 0) {
    const d: Diagnostic = { severity: 'error', code: 'XLSX_NO_SHEETS', message: 'A workbook needs at least one sheet.' };
    return { ok: false, issues: [d] };
  }
  const names: string[] = [];
  const notes: string[] = [];
  for (const s of sheets) {
    const n = sheetName(s.name, new Set(names));
    if (n !== s.name) notes.push(`Sheet name "${s.name}" was changed to "${n}".`);
    names.push(n);
  }
  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets
        .map(
          (_, i) =>
            `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
        )
        .join('')}</Types>`,
    ),
    '_rels/.rels': strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    ),
    'xl/workbook.xml': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names
        .map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
        .join('')}</sheets></workbook>`,
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${names
        .map(
          (_, i) =>
            `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
        )
        .join(
          '',
        )}<Relationship Id="rId${names.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    ),
    'xl/styles.xml': strToU8(STYLES),
  };

  sheets.forEach((s, i) => {
    const lastCol = col(Math.max(0, s.columns.length - 1));
    const rows: string[] = [];
    let r = 0;
    const merges: string[] = [];
    if (s.title !== undefined) {
      r++;
      rows.push(`<row r="${r}" ht="34" customHeight="1">${cell(`A${r}`, s.title, S.title)}${s.columns.slice(1).map((_, c) => `<c r="${col(c + 1)}${r}" s="${S.title}"/>`).join('')}</row>`);
      merges.push(`<mergeCell ref="A${r}:${lastCol}${r}"/>`);
      r++;
      rows.push(`<row r="${r}" ht="16" customHeight="1">${cell(`A${r}`, s.subtitle ?? '', S.subtitle)}${s.columns.slice(1).map((_, c) => `<c r="${col(c + 1)}${r}" s="${S.subtitle}"/>`).join('')}</row>`);
      merges.push(`<mergeCell ref="A${r}:${lastCol}${r}"/>`);
    }
    r++;
    const headerRow = r;
    rows.push(
      `<row r="${r}" ht="30" customHeight="1">${s.columns.map((c, n) => cell(`${col(n)}${r}`, c.header, c.kind === 'input' ? S.inputHeader : S.header)).join('')}</row>`,
    );
    s.rows.forEach((row, ri) => {
      r++;
      const tone = s.tones?.[ri];
      rows.push(
        `<row r="${r}">${s.columns.map((c, n) => cell(`${col(n)}${r}`, row[n] ?? '', bodyStyle(c.kind, row[n] ?? '', c.tone ? tone : undefined))).join('')}</row>`,
      );
    });
    files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"${i === 0 ? ' tabSelected="1"' : ''} showGridLines="0"><pane ySplit="${headerRow}" topLeftCell="A${headerRow + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${s.columns
        .map((c, n) => `<col min="${n + 1}" max="${n + 1}" width="${c.width}" customWidth="1"/>`)
        .join('')}</cols><sheetData>${rows.join('')}</sheetData><autoFilter ref="A${headerRow}:${lastCol}${Math.max(headerRow, r)}"/>${
        merges.length > 0 ? `<mergeCells count="${merges.length}">${merges.join('')}</mergeCells>` : ''
      }</worksheet>`,
    );
  });
  return { ok: true, value: { bytes: zipSync(files), sheetNames: names, notes } };
}
