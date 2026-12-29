import { collectPdf, PDF_COLORS, PDF_PAGE, registerFonts, rule, rupiah, write, writeDay, type PdfDoc } from '../../utils/pdf';
import { formatQuantity } from '../../utils/quantity';
import type PurchaseOrder from './model';
import { lineTotal } from './validation';

const { width: WIDTH, height: HEIGHT, margin: MARGIN, inner: INNER, bottom: BOTTOM } = PDF_PAGE;
const { muted: MUTED, accent: ACCENT } = PDF_COLORS;
const HALF = INNER / 2 - 12;
const RIGHT_X = MARGIN + INNER / 2 + 12;
const RIGHT = { x: RIGHT_X, width: HALF, align: 'right' } as const;
const CLOSING_BLOCK = 260;

const drawHeader = (doc: PdfDoc, { po_no, created_at, company }: PurchaseOrder): number => {
  let left = write(doc, company.company_name, MARGIN, { width: HALF, size: 15, bold: true });
  for (const line of [company.address, company.phone]) if (line) left = write(doc, line, left + 2, { width: HALF, color: MUTED });

  let right = write(doc, 'PURCHASE ORDER', MARGIN, { ...RIGHT, size: 20, bold: true, color: ACCENT });
  right = write(doc, po_no, right + 2, { ...RIGHT, bold: true });
  right = write(doc, writeDay(created_at), right, { ...RIGHT, color: MUTED });
  return Math.max(left, right) + 16;
};

const drawParties = (doc: PdfDoc, order: PurchaseOrder, top: number): number => {
  rule(doc, top);
  const y = top + 14;
  let left = write(doc, 'Kepada', y, { width: HALF, size: 8.5, color: MUTED });
  left = write(doc, order.supplier_name, left + 1, { width: HALF, size: 11, bold: true });
  for (const line of [`${order.supplier_contact}, ${order.supplier_phone}`, order.supplier_address]) left = write(doc, line, left, { width: HALF });

  const column = { x: RIGHT_X, width: HALF };
  let right = write(doc, 'Dikirim ke', y, { ...column, size: 8.5, color: MUTED });
  right = write(doc, order.company.company_name, right + 1, { ...column, size: 11, bold: true });
  right = write(doc, order.delivery_address, right, column);
  right = write(doc, `Dibutuhkan ${writeDay(new Date(order.needed_date))}`, right + 4, { ...column, bold: true });
  return Math.max(left, right) + 20;
};

const COLUMNS = [
  { label: 'No', x: MARGIN, width: 24, align: 'left' },
  { label: 'Barang', x: MARGIN + 30, width: 190, align: 'left' },
  { label: 'Jumlah', x: MARGIN + 226, width: 84, align: 'right' },
  { label: 'Harga', x: MARGIN + 316, width: 84, align: 'right' },
  { label: 'Subtotal', x: WIDTH - MARGIN - 95, width: 95, align: 'right' },
] as const;

const drawTableHeader = (doc: PdfDoc, top: number): number => {
  doc.rect(MARGIN - 8, top, INNER + 16, 24).fill('#f4f5fb');
  for (const { label, ...column } of COLUMNS) write(doc, label, top + 7, { ...column, size: 8.5, bold: true, color: MUTED });
  return top + 34;
};

const drawItems = (doc: PdfDoc, { items, total }: PurchaseOrder, top: number): number => {
  let y = drawTableHeader(doc, top);
  items.forEach((item, index) => {
    if (y + 40 > BOTTOM) {
      doc.addPage();
      y = drawTableHeader(doc, MARGIN);
    }
    const values = [String(index + 1), item.name, `${formatQuantity(item.quantity)} ${item.unit}`, rupiah(item.price), rupiah(lineTotal(item))];
    y = Math.max(...COLUMNS.map(({ label: _label, ...column }, i) => write(doc, values[i]!, y, column))) + 6;
    rule(doc, y, '#e8eaf1');
    y += 9;
  });
  write(doc, 'Total', y + 3, { x: MARGIN + 226, width: 84, align: 'right', bold: true });
  return write(doc, rupiah(total), y + 1, { x: WIDTH - MARGIN - 180, width: 180, align: 'right', bold: true, size: 12 }) + 10;
};

const drawSignature = (doc: PdfDoc, title: string, name: string, x: number, top: number) => {
  const column = { x, width: 170, align: 'center' } as const;
  write(doc, title, top, column);
  doc.moveTo(x, top + 74).lineTo(x + 170, top + 74).lineWidth(0.7).strokeColor(PDF_COLORS.text).stroke();
  write(doc, name, top + 80, column);
};

const drawClosing = (doc: PdfDoc, order: PurchaseOrder, top: number) => {
  let y = top;
  if (y + CLOSING_BLOCK > BOTTOM) {
    doc.addPage();
    y = MARGIN;
  }
  if (order.note) y = write(doc, `Catatan: ${order.note}`, y) + 10;
  doc.roundedRect(MARGIN, y, INNER, 44, 6).lineWidth(0.7).strokeColor(PDF_COLORS.line).stroke();
  write(doc, 'Pembayaran ditransfer ke', y + 8, { x: MARGIN + 12, width: INNER - 24, size: 8.5, color: MUTED });
  write(doc, `${order.bank_name} ${order.bank_account_no} a.n. ${order.bank_account_name}`, y + 22, { x: MARGIN + 12, width: INNER - 24, bold: true });
  y = write(doc, 'Mohon cantumkan nomor PO ini di surat jalan. Perubahan barang, jumlah, atau harga harus disetujui kedua pihak lebih dulu.', y + 56, { size: 8.5, color: MUTED }) + 18;
  drawSignature(doc, 'Pemesan', order.issued_by, MARGIN + 30, y);
  drawSignature(doc, 'Supplier', order.supplier_contact, WIDTH - MARGIN - 200, y);
};

export const noteFileName = ({ po_no }: Pick<PurchaseOrder, 'po_no'>): string => `Purchase-Order-${po_no.replace(/\//g, '-')}.pdf`;

/** PO untuk supplier, A4 */
export const renderPurchaseOrder = async (order: PurchaseOrder): Promise<Buffer> => {
  const { default: PDFDocument } = await import('pdfkit');
  const doc = registerFonts(new PDFDocument({ size: [WIDTH, HEIGHT], margin: 0, info: { Title: `Purchase Order ${order.po_no}`, Creator: 'Luma' } }));
  const done = collectPdf(doc);
  drawClosing(doc, order, drawItems(doc, order, drawParties(doc, order, drawHeader(doc, order))));
  write(doc, 'Dibuat dengan Luma', HEIGHT - MARGIN, { size: 8, color: MUTED, align: 'center' });
  doc.end();
  return done;
};
