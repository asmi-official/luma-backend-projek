/** Bagian markdown yang ditulis AI di dalam file: judul, paragraf, daftar, dan tabel */
export type Block =
  | { type: 'heading'; level: number; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'list'; ordered: boolean; items: string[] }
  | { type: 'table'; header: string[]; rows: string[][] };

const HEADING = /^(#{1,6})\s+(.*)$/;
const LIST_ITEM = /^\s*(?:[-*+]|(\d+)[.)])\s+(.*)$/;
const TABLE_SEPARATOR = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;

const cells = (row: string): string[] =>
  row
    .trim()
    .replace(/^\|/, '')
    .replace(/(?<!\\)\|$/, '')
    .split(/(?<!\\)\|/)
    .map((cell) => cell.replace(/\\\|/g, '|').replace(/<br\s*\/?>/gi, '\n').trim());

export const parseMarkdown = (markdown: string): Block[] => {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];
  const isTable = (i: number) => lines[i].includes('|') && i + 1 < lines.length && lines[i + 1].includes('-') && TABLE_SEPARATOR.test(lines[i + 1]);

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim() || RULE.test(line) || line.trim().startsWith('```')) {
      i += 1;
      continue;
    }
    if (isTable(i)) {
      const header = cells(line);
      const rows: string[][] = [];
      for (i += 2; i < lines.length && lines[i].includes('|'); i += 1) {
        const row = cells(lines[i]);
        rows.push(header.map((_, column) => row[column] ?? ''));
      }
      blocks.push({ type: 'table', header, rows });
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      blocks.push({ type: 'heading', level: heading[1].length, text: heading[2].trim() });
      i += 1;
      continue;
    }
    const first = LIST_ITEM.exec(line);
    if (first) {
      const items: string[] = [];
      const ordered = first[1] !== undefined;
      for (let item = LIST_ITEM.exec(line); item; item = i < lines.length ? LIST_ITEM.exec(lines[i]) : null) {
        items.push(item[2].trim());
        i += 1;
      }
      blocks.push({ type: 'list', ordered, items });
      continue;
    }
    const text: string[] = [];
    while (i < lines.length && lines[i].trim() && !HEADING.test(lines[i]) && !LIST_ITEM.test(lines[i]) && !isTable(i)) {
      text.push(lines[i].trim());
      i += 1;
    }
    blocks.push({ type: 'paragraph', text: text.join('\n') });
  }
  return blocks;
};

/** Potongan teks satu baris; **tebal** dipertahankan, *miring* dan tanda markdown lain dibuang */
export const inline = (text: string): { text: string; bold: boolean }[] =>
  text
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '$1 ($2)')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/(^|[\s(])[*_]([^*_\s][^*_\n]*)[*_](?=$|[\s).,;:!?])/g, '$1$2')
    .split(/(\*\*[^*]+\*\*)/)
    .filter(Boolean)
    .map((part) => (/^\*\*[^*]+\*\*$/.test(part) ? { text: part.slice(2, -2), bold: true } : { text: part, bold: false }));

export const plain = (text: string): string => inline(text).map((part) => part.text).join('');

export interface NumberCell {
  value: number;
  kind: 'rupiah' | 'percent' | 'percentDecimal' | 'grouped' | 'decimal' | 'plain';
}

/**
 * Angka di sel tabel (format Indonesia: "Rp 1.250.000", "12,5%"), supaya bisa dijumlahkan di Excel. Nomor telepon,
 * kode, dan tanggal tetap teks (null).
 */
export const parseNumber = (cell: string): NumberCell | null => {
  const match = /^(-)?(Rp\.?\s*)?(-)?(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d+))?\s*(%)?$/i.exec(plain(cell).trim());
  if (!match) return null;
  const [, minus, rupiah, minusAfter, whole, decimals, percent] = match;
  const digits = whole.replace(/\./g, '');
  const isGrouped = whole.includes('.');
  if (digits.length > 15 || (digits.length > 1 && digits.startsWith('0'))) return null;
  // angka panjang tanpa titik biasanya nomor (telepon, rekening), bukan jumlah
  if (!rupiah && !isGrouped && digits.length > 9) return null;
  const value = Number(`${digits}.${decimals ?? 0}`) * (minus || minusAfter ? -1 : 1);
  // toFixed: tanpa ini 69,9% menjadi 0.6990000000000001
  if (percent) return { value: Number((value / 100).toFixed(8)), kind: decimals ? 'percentDecimal' : 'percent' };
  if (rupiah) return { value, kind: 'rupiah' };
  return { value, kind: decimals ? 'decimal' : isGrouped ? 'grouped' : 'plain' };
};

/** Kolom yang isinya angka semua, untuk rata kanan */
export const numericColumns = (table: { header: string[]; rows: string[][] }): boolean[] =>
  table.header.map((_, column) => {
    const filled = table.rows.map((row) => row[column]).filter((cell) => cell && cell !== '-');
    return filled.length > 0 && filled.every((cell) => parseNumber(cell) !== null);
  });
