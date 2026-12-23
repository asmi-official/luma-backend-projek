import { strToU8, zipSync } from 'fflate';
import { parseNumber, plain, type Block, type NumberCell } from './markdown';

type Sheet = { name: string; header: string[]; rows: string[][] };

/** Satu tabel = satu sheet, dinamai dari judul di atasnya. Teks di luar tabel masuk ke sheet "Catatan". */
const toSheets = (blocks: Block[]): Sheet[] => {
  const sheets: Sheet[] = [];
  const notes: string[][] = [];
  let title = '';
  for (const block of blocks) {
    if (block.type === 'table') sheets.push({ name: title || 'Data', header: block.header, rows: block.rows });
    else if (block.type === 'heading') title = plain(block.text);
    else if (block.type === 'paragraph') block.text.split('\n').forEach((line) => notes.push([line]));
    else block.items.forEach((item) => notes.push([item]));
  }
  if (notes.length > 0 || sheets.length === 0) sheets.push({ name: 'Catatan', header: ['Catatan'], rows: notes });
  return sheets;
};

// ---------- CSV ----------

const csvCell = (cell: string): string => {
  const number = parseNumber(cell);
  if (number) return String(number.kind.startsWith('percent') ? plain(cell).trim() : number.value);
  const text = plain(cell);
  // teks yang diawali tanda rumus bisa dijalankan Excel saat file dibuka
  return /^[=+\-@\t]./.test(text) ? `'${text}` : text;
};

/** Semua tabel, dipisah baris kosong; tanpa tabel, teksnya apa adanya (AI bisa langsung menulis CSV) */
export const renderCsv = (blocks: Block[], content: string): Buffer => {
  const tables = blocks.filter((block) => block.type === 'table');
  const csv =
    tables.length === 0
      ? content.trim()
      : tables
          .map(({ header, rows }) => [header, ...rows].map((row) => row.map((cell) => `"${csvCell(cell).replace(/"/g, '""')}"`).join(',')).join('\r\n'))
          .join('\r\n\r\n');
  // BOM: tanpa ini Excel salah membaca huruf di luar ASCII
  return Buffer.from(`\uFEFF${csv}\r\n`);
};

// ---------- Excel ----------
// Ditulis langsung (xlsx = zip berisi XML): yang dibutuhkan hanya tabel sederhana

const STYLE: Record<NumberCell['kind'] | 'text' | 'header', number> = { text: 0, header: 1, rupiah: 2, percent: 3, percentDecimal: 4, grouped: 5, decimal: 6, plain: 7 };

const STYLES_XML = `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;Rp&quot;\\ #,##0;\\-&quot;Rp&quot;\\ #,##0"/></numFmts>
<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEDEFFB"/></patternFill></fill></fills>
<borders count="1"><border/></borders>
<cellStyleXfs count="1"><xf/></cellStyleXfs>
<cellXfs count="8">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
<xf numFmtId="0" fontId="1" fillId="2" borderId="0" applyFont="1" applyFill="1"/>
<xf numFmtId="164" fontId="0" fillId="0" borderId="0" applyNumberFormat="1"/>
<xf numFmtId="9" fontId="0" fillId="0" borderId="0" applyNumberFormat="1"/>
<xf numFmtId="10" fontId="0" fillId="0" borderId="0" applyNumberFormat="1"/>
<xf numFmtId="3" fontId="0" fillId="0" borderId="0" applyNumberFormat="1"/>
<xf numFmtId="4" fontId="0" fillId="0" borderId="0" applyNumberFormat="1"/>
<xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

const escapeXml = (text: string) =>
  text
    // karakter kontrol tidak boleh ada di XML, file-nya jadi rusak
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const columnName = (index: number): string => (index < 26 ? '' : columnName(Math.floor(index / 26) - 1)) + String.fromCharCode(65 + (index % 26));

const textCell = (ref: string, text: string, style: number) =>
  `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(text)}</t></is></c>`;

const sheetXml = ({ header, rows }: Sheet): string => {
  const widths = header.map((title, column) =>
    Math.min(60, Math.max(10, ...[title, ...rows.map((row) => row[column])].map((cell) => plain(cell).length + 3)))
  );
  const body = rows.map((row, r) => {
    const cells = row.map((cell, column) => {
      const ref = `${columnName(column)}${r + 2}`;
      const number = parseNumber(cell);
      return number ? `<c r="${ref}" s="${STYLE[number.kind]}"><v>${number.value}</v></c>` : textCell(ref, plain(cell), STYLE.text);
    });
    return `<row r="${r + 2}">${cells.join('')}</row>`;
  });
  const lastCell = `${columnName(header.length - 1)}${rows.length + 1}`;
  return `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
<cols>${widths.map((width, i) => `<col min="${i + 1}" max="${i + 1}" width="${width}" customWidth="1"/>`).join('')}</cols>
<sheetData><row r="1">${header.map((title, i) => textCell(`${columnName(i)}1`, plain(title), STYLE.header)).join('')}</row>${body.join('')}</sheetData>
<autoFilter ref="A1:${lastCell}"/></worksheet>`;
};

/** Aturan nama sheet Excel: maks. 31 karakter, tanpa \ / ? * [ ] :, dan tidak boleh kembar */
const sheetNames = (sheets: Sheet[]): string[] => {
  const used = new Set<string>();
  return sheets.map(({ name }) => {
    const base = name.replace(/[\\/?*[\]:]/g, ' ').replace(/\s+/g, ' ').replace(/^'+|'+$/g, '').trim() || 'Data';
    let unique = base.slice(0, 31).trim();
    for (let n = 2; used.has(unique.toLowerCase()); n += 1) unique = `${base.slice(0, 27).trim()} ${n}`;
    used.add(unique.toLowerCase());
    return unique;
  });
};

export const renderXlsx = (blocks: Block[]): Buffer => {
  const sheets = toSheets(blocks);
  const names = sheetNames(sheets);
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const ids = sheets.map((_, i) => i + 1);
  const files: Record<string, string> = {
    '[Content_Types].xml': `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${ids.map((id) => `<Override PartName="/xl/worksheets/sheet${id}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`,
    '_rels/.rels': `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${rel}"><sheets>${ids.map((id, i) => `<sheet name="${escapeXml(names[i])}" sheetId="${id}" r:id="rId${id}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${ids.map((id) => `<Relationship Id="rId${id}" Type="${rel}/worksheet" Target="worksheets/sheet${id}.xml"/>`).join('')}<Relationship Id="rId${ids.length + 1}" Type="${rel}/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml': STYLES_XML,
  };
  sheets.forEach((sheet, i) => (files[`xl/worksheets/sheet${i + 1}.xml`] = sheetXml(sheet)));
  const header = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  return Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([name, xml]) => [name, strToU8(header + xml)]))));
};
