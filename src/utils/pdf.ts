import path from 'path';

/** Font teks tidak punya emoji: tanpa ini tampil sebagai kotak kosong */
export const withoutEmoji = (text: string): string =>
  text.replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}\u{20E3}]/gu, '').replace(/ {2,}/g, ' ');

/** Isi PDF sesudah `doc.end()`. Panggil sebelum mulai menggambar */
export const collectPdf = (doc: PDFKit.PDFDocument): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

const fontPath = (weight: string) => path.resolve('assets', 'fonts', `Inter-${weight}.ttf`);

export const registerFonts = (doc: PDFKit.PDFDocument): PDFKit.PDFDocument =>
  doc.registerFont('regular', fontPath('Regular')).registerFont('bold', fontPath('Bold'));

/** Warna yang sama di struk dan invoice */
export const PDF_COLORS = { text: '#20242d', muted: '#6a7789', accent: '#4e5bd6', line: '#c5cad5' } as const;

export const rupiah = (amount: number | string): string => `Rp${Number(amount).toLocaleString('id-ID')}`;

/** A4, supaya bisa dicetak dan disimpan bagian keuangan pembeli */
export const PDF_PAGE = { width: 595, height: 842, margin: 48, inner: 499, bottom: 774 } as const;

export type PdfDoc = PDFKit.PDFDocument;
type PdfTextStyle = { x?: number; width?: number; size?: number; bold?: boolean; color?: string; align?: 'left' | 'right' | 'center' };

/** Menulis lalu membalas batas bawahnya, supaya kolom yang bersebelahan bisa mulai di garis yang sama */
export const write = (
  doc: PdfDoc,
  value: string,
  y: number,
  { x = PDF_PAGE.margin, width = PDF_PAGE.inner, size = 9.5, bold = false, color = PDF_COLORS.text, align = 'left' }: PdfTextStyle = {}
): number => {
  doc.font(bold ? 'bold' : 'regular').fontSize(size).fillColor(color).text(withoutEmoji(value), x, y, { width, align, lineGap: 2 });
  return doc.y;
};

export const rule = (doc: PdfDoc, y: number, color: string = PDF_COLORS.line) =>
  doc.moveTo(PDF_PAGE.margin, y).lineTo(PDF_PAGE.width - PDF_PAGE.margin, y).lineWidth(0.7).strokeColor(color).stroke();

export const writeDay = (date: Date): string => new Intl.DateTimeFormat('id-ID', { dateStyle: 'long', timeZone: 'Asia/Jakarta' }).format(date);
