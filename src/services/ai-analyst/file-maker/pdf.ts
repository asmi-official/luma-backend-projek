import fs from 'fs';
import { inline, numericColumns, plain, type Block } from './markdown';

// Docker: fonts-noto-core. Helvetica bawaan PDF hanya untuk komputer tanpa font ini
const FONTS = [
  ['/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf', '/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf'],
  ['/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'],
];

const TEXT = '#4a5361';
const DARK = '#20242d';
const LINE = '#d5d9e2';
const HEADER_FILL = '#edeffb';
const MARGIN = 48;
const PADDING = 5;

// font teks tidak punya emoji: tanpa ini tampil sebagai kotak kosong
const clean = (text: string) => text.replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}\u{20E3}]/gu, '').replace(/ {2,}/g, ' ');

export const renderPdf = async (blocks: Block[]): Promise<Buffer> => {
  const { default: PDFDocument } = await import('pdfkit');
  const isWide = blocks.some((block) => block.type === 'table' && block.header.length > 6);
  const doc = new PDFDocument({ size: 'A4', layout: isWide ? 'landscape' : 'portrait', margin: MARGIN, bufferPages: true, info: { Creator: 'Luma' } });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const [regular, bold] = FONTS.find((pair) => pair.every((file) => fs.existsSync(file))) ?? ['Helvetica', 'Helvetica-Bold'];
  doc.registerFont('regular', regular).registerFont('bold', bold);

  const width = doc.page.width - MARGIN * 2;
  const bottom = () => doc.page.height - MARGIN;
  const ensure = (height: number) => {
    if (doc.y + height > bottom()) doc.addPage();
  };

  const write = (text: string, x: number, size: number) => {
    const parts = inline(clean(text));
    doc.fontSize(size).fillColor(TEXT);
    parts.forEach((part, i) => {
      const options = { width: width - (x - MARGIN), lineGap: 2, continued: i < parts.length - 1 };
      doc.font(part.bold ? 'bold' : 'regular');
      if (i === 0) doc.text(part.text, x, doc.y, options);
      else doc.text(part.text, options);
    });
  };

  const table = (block: Extract<Block, { type: 'table' }>) => {
    const size = block.header.length > 8 ? 7.5 : 9;
    const isNumeric = numericColumns(block);
    const header = block.header.map((cell) => plain(clean(cell)));
    const rows = block.rows.map((row) => row.map((cell) => plain(clean(cell))));
    // baris total biasanya ditulis **tebal**
    const isBold = block.rows.map((row) => row.some((cell) => /^\*\*.+\*\*$/.test(cell)));

    // lebar kolom menurut isinya, lalu disesuaikan ke lebar halaman
    const natural = header.map((title, column) => {
      const longest = Math.max(
        doc.font('bold').fontSize(size).widthOfString(title),
        ...rows.map((row) => doc.font('regular').fontSize(size).widthOfString(row[column]))
      );
      return Math.min(longest + PADDING * 2 + 2, width * 0.45);
    });
    const total = natural.reduce((sum, value) => sum + value, 0);
    const columns = natural.map((value) => (value / total) * width);

    const heightOf = (cells: string[], font: string) =>
      Math.max(...cells.map((cell, i) => doc.font(font).fontSize(size).heightOfString(cell || ' ', { width: columns[i] - PADDING * 2 }))) + PADDING * 2;

    const draw = (cells: string[], isHeader: boolean, isStrong = isHeader) => {
      const font = isStrong ? 'bold' : 'regular';
      const top = doc.y;
      // satu baris tidak pernah lebih tinggi dari satu halaman
      const height = Math.min(heightOf(cells, font), bottom() - MARGIN - 60);
      if (isHeader) doc.rect(MARGIN, top, width, height).fill(HEADER_FILL);
      let x = MARGIN;
      cells.forEach((cell, i) => {
        doc
          .font(font)
          .fontSize(size)
          .fillColor(isStrong ? DARK : TEXT)
          .text(cell, x + PADDING, top + PADDING, { width: columns[i] - PADDING * 2, height: height - PADDING * 2, align: isNumeric[i] ? 'right' : 'left', ellipsis: true });
        x += columns[i];
      });
      doc.moveTo(MARGIN, top + height).lineTo(MARGIN + width, top + height).lineWidth(0.5).strokeColor(LINE).stroke();
      doc.x = MARGIN;
      doc.y = top + height;
    };

    ensure(heightOf(header, 'bold') + (rows[0] ? heightOf(rows[0], 'regular') : 0));
    draw(header, true);
    rows.forEach((row, i) => {
      if (doc.y + heightOf(row, 'regular') > bottom()) {
        doc.addPage();
        draw(header, true); // judul kolom diulang di setiap halaman
      }
      draw(row, false, isBold[i]);
    });
    doc.y += 14;
  };

  for (const block of blocks) {
    if (block.type === 'heading') {
      const size = [18, 14, 12][Math.min(block.level, 3) - 1];
      if (doc.y > MARGIN) doc.y += 8;
      ensure(size + 50); // judul tidak tertinggal sendirian di bawah halaman
      doc.font('bold').fontSize(size).fillColor(DARK).text(plain(clean(block.text)), MARGIN, doc.y, { width });
      doc.y += 6;
    } else if (block.type === 'paragraph') {
      block.text.split('\n').forEach((line) => write(line, MARGIN, 10.5));
      doc.y += 8;
    } else if (block.type === 'list') {
      block.items.forEach((item, i) => {
        ensure(18);
        const top = doc.y;
        doc.font('regular').fontSize(10.5).fillColor(TEXT).text(block.ordered ? `${i + 1}.` : '•', MARGIN + 4, top, { lineBreak: false });
        doc.y = top;
        write(item, MARGIN + 22, 10.5);
        doc.y += 3;
      });
      doc.y += 6;
    } else {
      table(block);
    }
  }

  const { count } = doc.bufferedPageRange();
  for (let page = 0; page < count; page += 1) {
    doc.switchToPage(page);
    // di area margin bawah: margin dimatikan dulu supaya pdfkit tidak membuka halaman baru
    doc.page.margins.bottom = 0;
    doc.font('regular').fontSize(8).fillColor('#8f99a7').text(`Halaman ${page + 1} dari ${count}`, MARGIN, doc.page.height - 32, { width, align: 'right', lineBreak: false });
  }
  doc.end();
  return done;
};
