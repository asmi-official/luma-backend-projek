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
