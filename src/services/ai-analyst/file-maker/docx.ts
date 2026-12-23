import { inline, numericColumns, plain, type Block } from './markdown';

const FONT = 'Calibri';
const MARGIN = 1134; // 2 cm

export const renderDocx = async (blocks: Block[]): Promise<Buffer> => {
  // dimuat saat dipakai saja: library-nya besar, dan memori server kecil
  const { AlignmentType, BorderStyle, Document, HeadingLevel, LevelFormat, Packer, PageOrientation, Paragraph, ShadingType, Table, TableCell, TableRow, TextRun, WidthType } =
    await import('docx');

  const HEADINGS = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3];
  const runs = (text: string, bold = false) =>
    text.split('\n').flatMap((line, i) => inline(line).map((part, j) => new TextRun({ text: part.text, bold: bold || part.bold || undefined, break: i > 0 && j === 0 ? 1 : undefined })));

  // A4 dalam twip, dikurangi margin kiri dan kanan
  const isWide = blocks.some((block) => block.type === 'table' && block.header.length > 6);
  const pageWidth = (isWide ? 16838 : 11906) - MARGIN * 2;

  const line = { style: BorderStyle.SINGLE, size: 4, color: 'D5D9E2' };
  const borders = { top: line, bottom: line, left: line, right: line };
  const table = (block: Extract<Block, { type: 'table' }>) => {
    const isNumeric = numericColumns(block);
    // lebar kolom menurut isi terpanjangnya
    const lengths = block.header.map((title, column) => Math.min(40, Math.max(6, ...[title, ...block.rows.map((row) => row[column])].map((cell) => plain(cell).length))));
    const total = lengths.reduce((sum, length) => sum + length, 0);
    const columnWidths = lengths.map((length) => Math.floor((length / total) * pageWidth));
    const row = (cells: string[], isHeader: boolean) =>
      new TableRow({
        tableHeader: isHeader,
        cantSplit: true,
        children: cells.map(
          (cell, column) =>
            new TableCell({
              borders,
              width: { size: columnWidths[column], type: WidthType.DXA },
              margins: { top: 60, bottom: 60, left: 100, right: 100 },
              shading: isHeader ? { type: ShadingType.CLEAR, color: 'auto', fill: 'EDEFFB' } : undefined,
              children: [new Paragraph({ alignment: isNumeric[column] ? AlignmentType.RIGHT : AlignmentType.LEFT, children: runs(cell, isHeader) })],
            })
        ),
      });
    return new Table({ width: { size: columnWidths.reduce((sum, width) => sum + width, 0), type: WidthType.DXA }, columnWidths, rows: [row(block.header, true), ...block.rows.map((cells) => row(cells, false))] });
  };

  let orderedLists = 0;
  const children = blocks.flatMap((block) => {
    switch (block.type) {
      case 'heading':
        return [new Paragraph({ heading: HEADINGS[Math.min(block.level, 3) - 1], spacing: { before: 240, after: 120 }, children: runs(block.text) })];
      case 'paragraph':
        return [new Paragraph({ spacing: { after: 160 }, children: runs(block.text) })];
      case 'list': {
        // instance baru: setiap daftar bernomor mulai lagi dari 1
        const instance = block.ordered ? (orderedLists += 1) : 0;
        const list = block.ordered ? { numbering: { reference: 'nomor', level: 0, instance } } : { bullet: { level: 0 } };
        return block.items.map((item) => new Paragraph({ ...list, spacing: { after: 60 }, children: runs(item) }));
      }
      case 'table':
        return [table(block), new Paragraph({ children: [] })];
    }
  });

  const document = new Document({
    creator: 'Luma',
    styles: {
      default: {
        document: { run: { font: FONT, size: 22 } },
        heading1: { run: { font: FONT, size: 32, bold: true, color: '20242D' } },
        heading2: { run: { font: FONT, size: 26, bold: true, color: '20242D' } },
        heading3: { run: { font: FONT, size: 23, bold: true, color: '20242D' } },
      },
    },
    numbering: {
      config: [
        {
          reference: 'nomor',
          levels: [{ level: 0, format: LevelFormat.DECIMAL, text: '%1.', alignment: AlignmentType.START, style: { paragraph: { indent: { left: 720, hanging: 360 } } } }],
        },
      ],
    },
    sections: [
      {
        properties: { page: { size: { width: 11906, height: 16838, orientation: isWide ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT }, margin: { top: MARGIN, bottom: MARGIN, left: MARGIN, right: MARGIN } } },
        children,
      },
    ],
  });
  return Packer.toBuffer(document);
};
