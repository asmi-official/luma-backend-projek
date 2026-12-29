import { collectPdf, PDF_COLORS, PDF_PAGE, registerFonts, rule, write, writeDay, type PdfDoc } from '../../utils/pdf';
import type SalesOrderItem from '../sales-order-items/model';
import type SalesOrder from '../sales-orders/model';
import type DeliveryOrder from './model';

type Seller = { company_name: string; address?: string | null; phone?: string | null };
type NoteOrder = Pick<SalesOrder, 'so_no' | 'buyer_name' | 'contact_phone' | 'customer_po_no'> & { items: Pick<SalesOrderItem, 'id' | 'product_name' | 'unit'>[] };

const { width: WIDTH, height: HEIGHT, margin: MARGIN, inner: INNER, bottom: BOTTOM } = PDF_PAGE;
const { muted: MUTED, accent: ACCENT } = PDF_COLORS;
const HALF = INNER / 2 - 12;
const RIGHT = { x: MARGIN + INNER / 2 + 12, width: HALF, align: 'right' } as const;
const SIGNATURE_BLOCK = 240;

const drawHeader = (doc: PdfDoc, { do_no, created_at }: DeliveryOrder, seller: Seller): number => {
  let left = write(doc, seller.company_name, MARGIN, { width: HALF, size: 15, bold: true });
  for (const line of [seller.address, seller.phone]) if (line) left = write(doc, line, left + 2, { width: HALF, color: MUTED });

  let right = write(doc, 'SURAT JALAN', MARGIN, { ...RIGHT, size: 20, bold: true, color: ACCENT });
  right = write(doc, do_no, right + 2, { ...RIGHT, bold: true });
  right = write(doc, writeDay(created_at), right, { ...RIGHT, color: MUTED });
  return Math.max(left, right) + 16;
};

const drawParties = (doc: PdfDoc, order: NoteOrder, delivery: DeliveryOrder, top: number): number => {
  rule(doc, top);
  const y = top + 14;
  let left = write(doc, 'Dikirim ke', y, { width: HALF, size: 8.5, color: MUTED });
  left = write(doc, order.buyer_name, left + 1, { width: HALF, size: 11, bold: true });
  const contact = delivery.recipient_name === order.buyer_name ? order.contact_phone : `${delivery.recipient_name}, ${order.contact_phone}`;
  for (const line of [contact, delivery.address]) left = write(doc, line, left, { width: HALF });

  let right = write(doc, 'Untuk pesanan', y, { ...RIGHT, size: 8.5, color: MUTED });
  right = write(doc, order.so_no, right + 1, { ...RIGHT, bold: true });
  if (order.customer_po_no) right = write(doc, `Nomor PO: ${order.customer_po_no}`, right, { ...RIGHT });
  if (delivery.return_order) right = write(doc, `Barang pengganti untuk return ${delivery.return_order.return_no}`, right, { ...RIGHT });
  if (delivery.courier) {
    const driver = [delivery.sender_name, delivery.driver_phone, delivery.vehicle_no].filter(Boolean).join(', ');
    right = write(doc, `Lewat ${delivery.courier}`, right + 6, { ...RIGHT });
    if (driver) right = write(doc, driver, right, { ...RIGHT });
  }
  return Math.max(left, right) + 20;
};

const COLUMNS = [
  { label: 'No', x: MARGIN, width: 24, align: 'left' },
  { label: 'Produk', x: MARGIN + 30, width: 320, align: 'left' },
  { label: 'Jumlah', x: WIDTH - MARGIN - 130, width: 130, align: 'right' },
] as const;

const drawTableHeader = (doc: PdfDoc, top: number): number => {
  doc.rect(MARGIN - 8, top, INNER + 16, 24).fill('#f4f5fb');
  for (const { label, ...column } of COLUMNS) write(doc, label, top + 7, { ...column, size: 8.5, bold: true, color: MUTED });
  return top + 34;
};

/** Tanpa harga, karena surat jalan dibaca sopir dan bagian gudang customer */
const drawItems = (doc: PdfDoc, order: NoteOrder, delivery: DeliveryOrder, top: number): number => {
  let y = drawTableHeader(doc, top);
  const shipped = order.items.flatMap(({ id, product_name, unit }) => {
    const item = delivery.items.find(({ sales_order_item_id }) => sales_order_item_id === id);
    return item ? [{ product_name, amount: `${item.quantity.toLocaleString('id-ID')} ${unit}` }] : [];
  });
  shipped.forEach(({ product_name, amount }, index) => {
    if (y + 40 > BOTTOM) {
      doc.addPage();
      y = drawTableHeader(doc, MARGIN);
    }
    const values = [String(index + 1), product_name, amount];
    y = Math.max(...COLUMNS.map(({ label: _label, ...column }, i) => write(doc, values[i]!, y, column))) + 6;
    rule(doc, y, '#e8eaf1');
    y += 9;
  });
  return y;
};

const drawSignature = (doc: PdfDoc, title: string, name: string | null, x: number, top: number) => {
  const column = { x, width: 170, align: 'center' } as const;
  write(doc, title, top, column);
  doc.moveTo(x, top + 86).lineTo(x + 170, top + 86).lineWidth(0.7).strokeColor(PDF_COLORS.text).stroke();
  write(doc, name ?? 'Nama jelas', top + 92, { ...column, color: name ? PDF_COLORS.text : MUTED });
};

/** Catatan dan tanda tangan selalu di halaman yang sama, karena halaman itu yang difoto */
const drawReceipt = (doc: PdfDoc, { sender_name, recipient_name, issued_by }: DeliveryOrder, top: number) => {
  let y = top + 8;
  if (y + SIGNATURE_BLOCK > BOTTOM) {
    doc.addPage();
    y = MARGIN;
  }
  y = write(doc, 'Barang sudah diterima dalam jumlah dan keadaan baik. Catatan penerima:', y, { color: MUTED }) + 4;
  doc.roundedRect(MARGIN, y, INNER, 54, 6).lineWidth(0.7).strokeColor(PDF_COLORS.line).stroke();
  y += 78;
  drawSignature(doc, 'Pengirim', sender_name, MARGIN + 30, y);
  drawSignature(doc, 'Penerima', recipient_name, WIDTH - MARGIN - 200, y);
  if (issued_by) write(doc, `Diterbitkan oleh ${issued_by}. Perubahan hanya lewat surat jalan baru.`, HEIGHT - MARGIN - 13, { size: 8, color: MUTED, align: 'center' });
};

export const noteFileName = ({ do_no }: DeliveryOrder): string => `Surat-Jalan-${do_no.replace(/\//g, '-')}.pdf`;

/** Surat jalan satu DO, A4 */
export const renderDeliveryNote = async (order: NoteOrder, delivery: DeliveryOrder, seller: Seller): Promise<Buffer> => {
  const { default: PDFDocument } = await import('pdfkit');
  const doc = registerFonts(new PDFDocument({ size: [WIDTH, HEIGHT], margin: 0, info: { Title: `Surat Jalan ${delivery.do_no}`, Creator: 'Luma' } }));
  const done = collectPdf(doc);
  const table = drawParties(doc, order, delivery, drawHeader(doc, delivery, seller));
  drawReceipt(doc, delivery, drawItems(doc, order, delivery, table));
  write(doc, 'Dibuat dengan Luma', HEIGHT - MARGIN, { size: 8, color: MUTED, align: 'center' });
  doc.end();
  return done;
};
