import { create as createQr } from 'qrcode';
import { collectPdf, PDF_COLORS, PDF_PAGE, registerFonts, rule, rupiah, write, writeDay, type PdfDoc } from './pdf';
import { formatPacked, shownPrice, shownSubtotal, type Pack } from './pack';
import { formatQuantity } from './quantity';

const { width: WIDTH, height: HEIGHT, margin: MARGIN, inner: INNER, bottom: BOTTOM } = PDF_PAGE;
const { text: TEXT, muted: MUTED, accent: ACCENT, line: LINE } = PDF_COLORS;
const RIGHT_EDGE = WIDTH - MARGIN;
const GUTTER = 24;
const HALF = (INNER - GUTTER) / 2;
const RIGHT_X = RIGHT_EDGE - HALF;
/** Jarak yang sama di antara semua bagian */
const GAP = 24;
const SOFT_LINE = '#e8eaf1';
const TONES = { good: '#149042', wait: '#a85f33', bad: '#c0283a' } as const;

type Tone = keyof typeof TONES;
export type Mark = { label: string; tone: Tone };
type PartyBlock = { label: string; name: string; lines: (string | null | undefined)[] };

/** Satu pihak di dokumen. Tanpa mark = ruang kosong untuk tanda tangan basah */
export type Signatory = { role: string; party: string; mark: Mark | null; name: string; position?: string; note?: string };

export type OfficialDocument = {
  title: string;
  no: string;
  created_at: Date;
  status: Mark;
  company: { name: string; address?: string | null; phone?: string | null };
  parties: [PartyBlock, PartyBlock];
  /** Kosong = dokumen tanpa barang, misalnya bukti pembayaran. price kosong = tanpa harga, misalnya surat jalan */
  /** quantity dan price per `unit`; ditulis per satuan besar kalau pack_unit terisi */
  items: ({ name: string; quantity: number; unit: string; price?: number } & Pack)[];
  /** Daftar yang bukan barang, misalnya pemakaian promo. share = lebar kolomnya dalam persen */
  table?: { columns: { label: string; share: number; align?: 'left' | 'right' }[]; rows: string[][] };
  /** Baris di atas totalnya, misalnya potongan promo */
  deductions?: { label: string; amount: number }[];
  total?: { label: string; amount: number };
  facts: { label: string; value: string; link?: string }[];
  /** Bukti yang ikut di dokumennya. Tanpa photo cukup lewat link-nya */
  evidence?: { title: string; note: string; photo: Buffer | null; link: string | null };
  /** Kotak kosong untuk ditulis tangan oleh penerima */
  writing_box?: string;
  /** Tidak ada untuk lampiran, yang isinya hanya bukti dan tidak disetujui siapa pun */
  signatories?: { title: string; both: [Signatory, Signatory] };
  /** Halaman cek keaslian. Kosong selama dokumennya belum resmi */
  check_url: string | null;
  closing: string;
};

/** Teks di tengah kotaknya, tegak maupun mendatar: pdfkit menaruh teks dari garis atas hurufnya */
const stamp = (doc: PdfDoc, { label, tone }: Mark, { x, y, width, height, size }: Record<'x' | 'y' | 'width' | 'height' | 'size', number>) => {
  const color = TONES[tone];
  doc.roundedRect(x, y, width, height, 4).lineWidth(1).strokeColor(color).stroke();
  doc.font('bold').fontSize(size).fillColor(color);
  doc.text(label, x, y + height / 2, { width, align: 'center', baseline: 'middle', lineBreak: false, characterSpacing: 0.6 });
};

const stampWidth = (doc: PdfDoc, label: string, size: number): number => doc.font('bold').fontSize(size).widthOfString(label, { characterSpacing: 0.6 }) + 26;

const drawHeader = (doc: PdfDoc, { company, title, no, created_at, status }: OfficialDocument): number => {
  let left = write(doc, company.name, MARGIN, { width: HALF, size: 15, bold: true });
  for (const line of [company.address, company.phone]) if (line) left = write(doc, line, left + 2, { width: HALF, color: MUTED });

  const column = { x: RIGHT_X, width: HALF, align: 'right' } as const;
  let right = write(doc, title, MARGIN, { ...column, size: 18, bold: true, color: ACCENT });
  right = write(doc, no, right + 2, { ...column, bold: true });
  right = write(doc, writeDay(created_at), right, { ...column, color: MUTED });
  const width = stampWidth(doc, status.label, 8.5);
  stamp(doc, status, { x: RIGHT_EDGE - width, y: right + 6, width, height: 20, size: 8.5 });
  return Math.max(left, right + 26) + GAP;
};

const drawParties = (doc: PdfDoc, { parties }: OfficialDocument, top: number): number => {
  rule(doc, top);
  const bottoms = parties.map(({ label, name, lines }, index) => {
    // rata kanan supaya segaris dengan judul di atasnya dan angka di tabel
    const column = index === 0 ? ({ x: MARGIN, width: HALF } as const) : ({ x: RIGHT_X, width: HALF, align: 'right' } as const);
    let y = write(doc, label, top + GAP, { ...column, size: 8.5, color: MUTED });
    y = write(doc, name, y + 2, { ...column, size: 11, bold: true });
    for (const line of lines) if (line) y = write(doc, line, y, column);
    return y;
  });
  return Math.max(...bottoms) + GAP;
};

type Column = { label: string; x: number; width: number; align: 'left' | 'right' };

const PRICED_COLUMNS: Column[] = [
  { label: 'No', x: MARGIN, width: 24, align: 'left' },
  { label: 'Barang', x: MARGIN + 30, width: 190, align: 'left' },
  { label: 'Jumlah', x: MARGIN + 226, width: 84, align: 'right' },
  { label: 'Harga', x: MARGIN + 316, width: 84, align: 'right' },
  { label: 'Subtotal', x: RIGHT_EDGE - 95, width: 95, align: 'right' },
];
const PLAIN_COLUMNS: Column[] = [
  { label: 'No', x: MARGIN, width: 24, align: 'left' },
  { label: 'Barang', x: MARGIN + 30, width: 320, align: 'left' },
  { label: 'Jumlah', x: RIGHT_EDGE - 130, width: 130, align: 'right' },
];

const drawTableHeader = (doc: PdfDoc, columns: Column[], top: number): number => {
  rule(doc, top);
  let y = top + 8;
  for (const { label, ...column } of columns) y = write(doc, label, top + 8, { ...column, size: 8.5, bold: true, color: MUTED });
  rule(doc, y + 5);
  return y + 14;
};

const drawTotal = (doc: PdfDoc, { total, deductions = [] }: OfficialDocument, top: number): number => {
  if (!total) return top;
  let y = top;
  if (y + 40 + deductions.length * 18 > BOTTOM) {
    doc.addPage();
    y = MARGIN;
  }
  for (const { label, amount } of deductions) {
    write(doc, label, y + 2, { width: HALF, color: MUTED });
    y = write(doc, amount < 0 ? `-${rupiah(-amount)}` : rupiah(amount), y + 2, { x: RIGHT_X, width: HALF, align: 'right' }) + 2;
  }
  write(doc, total.label, y + 5, { width: HALF, size: 10, bold: true });
  const bottom = write(doc, rupiah(total.amount), y + 2, { x: RIGHT_X, width: HALF, align: 'right', bold: true, size: 13 }) + 6;
  rule(doc, bottom);
  return bottom + GAP;
};

/** Keterangan kecil di bawah baris yang dibeli per satuan besar */
const packNotes = ({ quantity, unit, price, pack_unit, pack_size }: OfficialDocument['items'][number]): string[] => {
  if (!pack_unit || !pack_size) return [];
  // tanpa harga berarti surat jalan: gudang menghitung satuan kecilnya juga
  return ['', `1 ${pack_unit} isi ${formatQuantity(Number(pack_size))} ${unit}`, price === undefined && quantity >= Number(pack_size) ? `${formatQuantity(quantity)} ${unit}` : ''];
};

const drawTable = (doc: PdfDoc, { columns, rows }: NonNullable<OfficialDocument['table']>, top: number): number => {
  const GAP_X = 8;
  let x = MARGIN;
  const placed = columns.map(({ label, share, align = 'left' }): Column => {
    const column = { label, x, width: (INNER * share) / 100 - GAP_X, align };
    x += (INNER * share) / 100;
    return align === 'right' ? { ...column, x: column.x + GAP_X } : column;
  });
  let y = drawTableHeader(doc, placed, top);
  for (const row of rows) {
    if (y + 40 > BOTTOM) {
      doc.addPage();
      y = drawTableHeader(doc, placed, MARGIN);
    }
    y = Math.max(...placed.map(({ label: _label, ...column }, i) => write(doc, row[i] ?? '', y, column))) + 6;
    rule(doc, y, SOFT_LINE);
    y += 9;
  }
  return y;
};

const drawItems = (doc: PdfDoc, document: OfficialDocument, top: number): number => {
  const { items, total, table } = document;
  if (table) {
    const y = drawTable(doc, table, top);
    return total ? drawTotal(doc, document, y) : y + GAP - 9;
  }
  if (items.length === 0) {
    rule(doc, top);
    return drawTotal(doc, document, top + 6);
  }
  const columns = items.some(({ price }) => price !== undefined) ? PRICED_COLUMNS : PLAIN_COLUMNS;
  let y = drawTableHeader(doc, columns, top);
  items.forEach((item, index) => {
    const { name, quantity, unit, price } = item;
    if (y + 40 > BOTTOM) {
      doc.addPage();
      y = drawTableHeader(doc, columns, MARGIN);
    }
    const values = [String(index + 1), name, formatPacked(quantity, unit, item), ...(price === undefined ? [] : [rupiah(shownPrice({ ...item, price })), rupiah(shownSubtotal({ ...item, price }))])];
    const notes = packNotes(item);
    y =
      Math.max(
        ...columns.map(({ label: _label, ...column }, i) => {
          const bottom = write(doc, values[i] ?? '', y, column);
          return notes[i] ? write(doc, notes[i], bottom, { ...column, size: 8.5, color: MUTED }) : bottom;
        })
      ) + 6;
    rule(doc, y, SOFT_LINE);
    y += 9;
  });
  return total ? drawTotal(doc, document, y) : y + GAP - 9;
};

const FACT_LABEL = 110;

const drawFacts = (doc: PdfDoc, { facts }: OfficialDocument, top: number): number => {
  let y = top;
  for (const { label, value, link } of facts) {
    if (y + 40 > BOTTOM) {
      doc.addPage();
      y = MARGIN;
    }
    write(doc, label, y, { width: FACT_LABEL, color: MUTED });
    const start = y;
    y = write(doc, value, y, { x: MARGIN + FACT_LABEL, width: INNER - FACT_LABEL, bold: true, color: link ? ACCENT : TEXT });
    if (link) doc.link(MARGIN + FACT_LABEL, start, INNER - FACT_LABEL, y - start, link);
    y += 4;
  }
  return facts.length > 0 ? y - 4 + GAP : top;
};

const PHOTO = 84;

const drawEvidence = (doc: PdfDoc, { evidence }: OfficialDocument, top: number): number => {
  if (!evidence) return top;
  const { title, note, photo, link } = evidence;
  const height = photo ? PHOTO + 20 : 66;
  let y = top;
  if (y + height > BOTTOM) {
    doc.addPage();
    y = MARGIN;
  }
  doc.roundedRect(MARGIN, y, INNER, height, 6).lineWidth(0.7).strokeColor(LINE).stroke();
  if (photo) doc.image(photo, MARGIN + 10, y + 10, { fit: [PHOTO, PHOTO], align: 'center', valign: 'center' });
  const column = { x: MARGIN + 14 + (photo ? PHOTO + 10 : 0), width: INNER - 28 - (photo ? PHOTO + 10 : 0) };
  let text = write(doc, title, y + height / 2 - (link ? 21 : 14), { ...column, bold: true });
  text = write(doc, note, text, { ...column, color: MUTED });
  if (link) {
    write(doc, 'Buka bukti ukuran penuh', text, { ...column, bold: true, color: ACCENT });
    doc.link(column.x, text, column.width, 14, link);
  }
  return y + height + GAP;
};

const SIGNATORY_HEIGHT = 142;
const BOX_HEIGHT = 48;
const QR_SIZE = 68;

/** Cap digital, atau ruang kosong untuk tanda tangan, lalu nama dan waktunya */
const drawSignatory = (doc: PdfDoc, { role, party, mark, name, position, note }: Signatory, x: number, top: number) => {
  const width = INNER / 2;
  const column = { x: x + 12, width: width - 24, align: 'center' } as const;
  let y = write(doc, role, top + 14, { ...column, size: 8.5, color: MUTED });
  y = write(doc, party, y + 1, { ...column, bold: true });
  if (!mark) {
    const line = top + SIGNATORY_HEIGHT - 26;
    doc.moveTo(x + 40, line).lineTo(x + width - 40, line).lineWidth(0.7).strokeColor(TEXT).stroke();
    write(doc, name, line + 5, { ...column, bold: true });
    return;
  }
  const boxWidth = Math.max(116, stampWidth(doc, mark.label, 10.5));
  const box = { x: x + (width - boxWidth) / 2, y: y + 10, width: boxWidth, height: 28, size: 10.5 };
  stamp(doc, mark, box);
  y = write(doc, name, box.y + box.height + 12, { ...column, size: 10.5, bold: true });
  if (position) y = write(doc, position, y, { ...column, color: MUTED });
  if (note) write(doc, note, y + 1, { ...column, size: 8.5, color: mark.tone === 'good' ? TEXT : TONES[mark.tone] });
};

/** Digambar sebagai kotak vektor supaya tetap tajam saat dicetak */
const drawQr = (doc: PdfDoc, text: string, x: number, y: number) => {
  const { size, data } = createQr(text, { errorCorrectionLevel: 'M' }).modules;
  const cell = QR_SIZE / size;
  data.forEach((isDark, index) => {
    if (isDark) doc.rect(x + (index % size) * cell, y + Math.floor(index / size) * cell, cell, cell);
  });
  doc.fill(TEXT);
};

/** Yang memegang PDF bisa mencocokkannya dengan yang tersimpan di Luma, jadi PDF yang diedit ketahuan */
const drawCheck = (doc: PdfDoc, { check_url, closing, items }: OfficialDocument, top: number) => {
  if (!check_url) return write(doc, closing, top, { size: 8.5, color: MUTED });
  drawQr(doc, check_url, MARGIN, top);
  const column = { x: MARGIN + QR_SIZE + 16, width: INNER - QR_SIZE - 16 };
  let y = write(doc, 'Cek keaslian dokumen', top + 4, { ...column, bold: true });
  const compared = items.length > 0 ? 'barang, jumlah, atau harganya' : 'isinya';
  y = write(doc, `Pindai QR ini untuk melihat isi aslinya dan status terbarunya di Luma. Kalau ${compared} berbeda dengan dokumen ini, pakai yang ada di Luma.`, y + 2, { ...column, size: 8.5, color: MUTED });
  return write(doc, closing, y + 2, { ...column, size: 8.5, color: MUTED });
};

/** Kedua pihak dan QR selalu di halaman yang sama, karena halaman itu yang ditandatangani dan difoto */
const drawClosing = (doc: PdfDoc, document: OfficialDocument, top: number) => {
  const { writing_box, signatories, check_url } = document;
  let y = top;
  if (y + (writing_box ? BOX_HEIGHT + 42 : 0) + (signatories ? SIGNATORY_HEIGHT : 0) + (check_url ? QR_SIZE : 30) + 40 > BOTTOM) {
    doc.addPage();
    y = MARGIN;
  }
  if (writing_box) {
    y = write(doc, writing_box, y, { color: MUTED }) + 6;
    doc.roundedRect(MARGIN, y, INNER, BOX_HEIGHT, 6).lineWidth(0.7).strokeColor(LINE).stroke();
    y += BOX_HEIGHT + GAP;
  }
  if (!signatories) return drawCheck(doc, document, y);
  y = write(doc, signatories.title, y, { size: 11, bold: true }) + 8;
  doc.roundedRect(MARGIN, y, INNER, SIGNATORY_HEIGHT, 6).lineWidth(0.7).strokeColor(LINE).stroke();
  doc.moveTo(WIDTH / 2, y).lineTo(WIDTH / 2, y + SIGNATORY_HEIGHT).stroke();
  signatories.both.forEach((signatory, index) => drawSignatory(doc, signatory, MARGIN + (index * INNER) / 2, y));
  return drawCheck(doc, document, y + SIGNATORY_HEIGHT + 16);
};

export const writeTime = (date: Date): string =>
  `${writeDay(date)}, ${new Intl.DateTimeFormat('id-ID', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta' }).format(date)} WIB`;

/** Bentuk yang sama untuk semua dokumen antara dua pihak (invoice, surat jalan, PO, return), A4 */
export const renderOfficialDocument = async (document: OfficialDocument): Promise<Buffer> => {
  const { default: PDFDocument } = await import('pdfkit');
  const doc = registerFonts(new PDFDocument({ size: [WIDTH, HEIGHT], margin: 0, info: { Title: `${document.title} ${document.no}`, Creator: 'Luma' } }));
  const done = collectPdf(doc);
  const facts = drawFacts(doc, document, drawItems(doc, document, drawParties(doc, document, drawHeader(doc, document))));
  drawClosing(doc, document, drawEvidence(doc, document, facts));
  write(doc, 'Dibuat dengan Luma', HEIGHT - MARGIN, { size: 8, color: MUTED, align: 'center' });
  doc.end();
  return done;
};
