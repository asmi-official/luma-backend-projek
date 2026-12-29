import { collectPdf, PDF_COLORS, PDF_PAGE, registerFonts, rule, rupiah, withoutEmoji, write, writeDay, type PdfDoc } from '../../utils/pdf';
import type SalesOrderItem from '../sales-order-items/model';
import type SalesOrder from './model';

type Seller = { company_name: string; address?: string | null; phone?: string | null };
type InvoiceOrder = Pick<
  SalesOrder,
  'so_no' | 'buyer_name' | 'contact_name' | 'contact_phone' | 'address' | 'customer_po_no' | 'note' | 'total' | 'created_at' | 'paid_at'
> & { items: Pick<SalesOrderItem, 'product_name' | 'unit' | 'quantity' | 'price'>[] };
type Payment = { method: string; is_test: boolean } | null;

const { width: WIDTH, height: HEIGHT, margin: MARGIN, inner: INNER, bottom: BOTTOM } = PDF_PAGE;

const COLUMNS = [
  { label: 'Produk', x: MARGIN, width: 215, align: 'left' },
  { label: 'Jumlah', x: 268, width: 85, align: 'right' },
  { label: 'Harga', x: 358, width: 85, align: 'right' },
  { label: 'Total', x: 448, width: WIDTH - MARGIN - 448, align: 'right' },
] as const;

const { muted: MUTED, accent: ACCENT } = PDF_COLORS;

const HALF = INNER / 2 - 12;
const RIGHT = { x: MARGIN + INNER / 2 + 12, width: HALF, align: 'right' } as const;

const drawHeader = (doc: PdfDoc, order: InvoiceOrder, seller: Seller): number => {
  let left = write(doc, seller.company_name, MARGIN, { width: HALF, size: 15, bold: true });
  for (const line of [seller.address, seller.phone]) if (line) left = write(doc, line, left + 2, { width: HALF, color: MUTED });

  let right = write(doc, 'INVOICE', MARGIN, { ...RIGHT, size: 20, bold: true, color: ACCENT });
  right = write(doc, order.so_no, right + 2, { ...RIGHT, bold: true });
  right = write(doc, writeDay(order.created_at), right, { ...RIGHT, color: MUTED });
  return Math.max(left, right) + 16;
};

const drawParties = (doc: PdfDoc, order: InvoiceOrder, top: number): number => {
  rule(doc, top);
  const y = top + 14;
  let left = write(doc, 'Untuk', y, { width: HALF, size: 8.5, color: MUTED });
  left = write(doc, order.buyer_name, left + 1, { width: HALF, size: 11, bold: true });
  const contact = order.contact_name === order.buyer_name ? order.contact_phone : `${order.contact_name}, ${order.contact_phone}`;
  for (const line of [contact, order.address]) if (line) left = write(doc, line, left, { width: HALF });

  let right = write(doc, 'Status', y, { ...RIGHT, size: 8.5, color: MUTED });
  right = write(doc, order.paid_at ? 'LUNAS' : 'BELUM DIBAYAR', right + 1, { ...RIGHT, size: 11, bold: true, color: order.paid_at ? '#17734a' : '#9a5a12' });
  if (order.paid_at) right = write(doc, `Dibayar ${writeDay(order.paid_at)}`, right, { ...RIGHT });
  if (order.customer_po_no) right = write(doc, `Nomor PO: ${order.customer_po_no}`, right, { ...RIGHT });
  return Math.max(left, right) + 20;
};

const drawTableHeader = (doc: PdfDoc, top: number): number => {
  doc.rect(MARGIN - 8, top, INNER + 16, 24).fill('#f4f5fb');
  for (const { label, ...column } of COLUMNS) write(doc, label, top + 7, { ...column, size: 8.5, bold: true, color: MUTED });
  return top + 34;
};

const drawItems = (doc: PdfDoc, items: InvoiceOrder['items'], top: number): number => {
  let y = drawTableHeader(doc, top);
  for (const { product_name, unit, quantity, price } of items) {
    const values = [product_name, `${quantity.toLocaleString('id-ID')} ${unit}`, rupiah(price), rupiah(Number(price) * quantity)];
    doc.font('regular').fontSize(9.5);
    const height = Math.max(...COLUMNS.map(({ width }, i) => doc.heightOfString(withoutEmoji(values[i]!), { width, lineGap: 2 })));
    // pesanan yang produknya banyak berlanjut ke halaman berikutnya, lengkap dengan judul kolomnya
    if (y + height > BOTTOM) {
      doc.addPage();
      y = drawTableHeader(doc, MARGIN);
    }
    COLUMNS.forEach(({ label: _label, ...column }, i) => write(doc, values[i]!, y, column));
    y += height + 8;
    rule(doc, y, '#e8eaf1');
    y += 9;
  }
  return y;
};

const drawPayLink = (doc: PdfDoc, payUrl: string, top: number): number => {
  doc.roundedRect(MARGIN, top, INNER, 64, 8).fill('#f6f7fe');
  write(doc, 'Bayar lewat link ini', top + 12, { x: MARGIN + 14, width: INNER - 28, bold: true });
  doc.font('regular').fontSize(9.5).fillColor(ACCENT).text(payUrl, MARGIN + 14, top + 32, { width: INNER - 28, link: payUrl, underline: true });
  return top + 80;
};

/** Total, cara bayar, dan catatan tetap satu kesatuan, jadi pindah halaman bersama-sama */
const drawSummary = (doc: PdfDoc, order: InvoiceOrder, payment: Payment, payUrl: string | null, top: number) => {
  let y = top + 4;
  if (y + 170 > BOTTOM) {
    doc.addPage();
    y = MARGIN;
  }
  write(doc, 'Total', y + 3, { ...RIGHT, width: 90, align: 'left', bold: true });
  y = write(doc, rupiah(order.total), y, { ...RIGHT, size: 15, bold: true, color: ACCENT }) + 18;
  if (payment) y = write(doc, `Pembayaran: ${payment.method}${payment.is_test ? ' (pembayaran tes, bukan uang asli)' : ''}`, y) + 10;
  if (!order.paid_at && payUrl) y = drawPayLink(doc, payUrl, y);
  if (order.note) write(doc, `Catatan: ${order.note}`, y, { color: MUTED });
};

/** Invoice satu Sales Order. Sebelum lunas menjadi tagihan dengan link bayar; sesudah lunas menjadi buktinya */
export const renderSalesOrderInvoice = async (order: InvoiceOrder, seller: Seller, payment: Payment, payUrl: string | null): Promise<Buffer> => {
  const { default: PDFDocument } = await import('pdfkit');
  const doc = registerFonts(new PDFDocument({ size: [WIDTH, HEIGHT], margin: 0, info: { Title: `Invoice ${order.so_no}`, Creator: 'Luma' } }));
  const done = collectPdf(doc);
  const table = drawParties(doc, order, drawHeader(doc, order, seller));
  drawSummary(doc, order, payment, payUrl, drawItems(doc, order.items, table));
  write(doc, 'Dibuat dengan Luma', HEIGHT - MARGIN, { size: 8, color: MUTED, align: 'center' });
  doc.end();
  return done;
};
