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
