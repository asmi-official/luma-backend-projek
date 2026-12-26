import path from 'path';
import { VA_BANKS, type VaBank } from '../../clients/midtrans';
import { collectPdf, withoutEmoji } from '../../utils/pdf';
import type TransactionItem from '../transaction-items/model';
import type SalesTransaction from './model';

type Branch = { company_name: string; address?: string | null };
type Relations = { items: TransactionItem[]; payment_method: { value_param: string } | null; cashier: { full_name: string } | null };

const fontPath = (weight: string) => path.resolve('assets', 'fonts', `Inter-${weight}.ttf`);

// lebar kertas struk 80 mm, supaya terbaca di HP tanpa diperbesar
const WIDTH = 227;
const MARGIN = 16;
const INNER = WIDTH - MARGIN * 2;
const GAP = 8;

const TEXT = '#20242d';
const MUTED = '#6a7789';
const ACCENT = '#4e5bd6';
const LINE = '#c5cad5';

type Style = { size?: number; bold?: boolean; color?: string; align?: 'left' | 'center' | 'right' };

const METHOD_LABELS: Record<string, string> = { TUNAI: 'Tunai', VA: 'Virtual Account', 'E-WALLET': 'E-Wallet' };

const rupiah = (amount: number | string): string => `Rp${Number(amount).toLocaleString('id-ID')}`;

const paidAtLabel = (at: Date | null): string =>
  `${new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Jakarta' }).format(at ?? new Date())} WIB`;

const drawText = (doc: PDFKit.PDFDocument, text: string, { size = 8.5, bold = false, color = TEXT, align = 'left' }: Style = {}) =>
  doc.font(bold ? 'bold' : 'regular').fontSize(size).fillColor(color).text(withoutEmoji(text), MARGIN, doc.y, { width: INNER, align, lineGap: 1.5 });

/** Label di kiri dan nilainya di kanan; nilai yang panjang turun baris tanpa menimpa labelnya */
const drawRow = (doc: PDFKit.PDFDocument, label: string, value: string, { size = 8.5, bold = false, color = TEXT }: Style = {}) => {
  const top = doc.y;
  doc.font(bold ? 'bold' : 'regular').fontSize(size);
  const labelWidth = doc.widthOfString(label) + 1;
  doc.fillColor(bold ? color : MUTED).text(label, MARGIN, top, { lineBreak: false });
  doc.fillColor(color).text(withoutEmoji(value), MARGIN + labelWidth + GAP, top, { width: INNER - labelWidth - GAP, align: 'right', lineGap: 1.5 });
  doc.y += 3;
};

const drawLine = (doc: PDFKit.PDFDocument) => {
  const y = doc.y + 5;
  doc.moveTo(MARGIN, y).lineTo(WIDTH - MARGIN, y).lineWidth(0.7).dash(2, { space: 2 }).strokeColor(LINE).stroke().undash();
  doc.y = y + 8;
};

/** Kepala struk: tempat, lalu nomor besar yang disebutkan pelanggan saat mengambil pesanannya */
const drawHeader = (doc: PDFKit.PDFDocument, order: SalesTransaction, branch: Branch) => {
  doc.registerFont('regular', fontPath('Regular')).registerFont('bold', fontPath('Bold'));
  doc.y = MARGIN;
  drawText(doc, branch.company_name, { size: 12, bold: true, align: 'center' });
  if (branch.address) drawText(doc, branch.address, { size: 7.5, color: MUTED, align: 'center' });
  if (order.is_test) drawText(doc, 'PEMBAYARAN TES, BUKAN UANG ASLI', { size: 7.5, bold: true, align: 'center' });
  drawLine(doc);

  if (!order.customer_name) return;
  drawText(doc, 'No. Pesanan', { size: 7.5, color: MUTED, align: 'center' });
  drawText(doc, order.transaction_no.slice(-4), { size: 20, bold: true, color: ACCENT, align: 'center' });
  drawLine(doc);
};

const drawReceipt = (doc: PDFKit.PDFDocument, order: SalesTransaction & Relations, branch: Branch) => {
  drawHeader(doc, order, branch);

  const bank = order.payment_proof?.bank as VaBank | undefined;
  const method = order.payment_method?.value_param ?? '-';
  drawRow(doc, 'No. Invoice', order.transaction_no);
  drawRow(doc, 'Dibayar', paidAtLabel(order.paid_at));
  if (order.customer_name) drawRow(doc, 'Pemesan', order.customer_name);
  else drawRow(doc, 'Kasir', order.cashier?.full_name ?? '-');
  drawRow(doc, 'Pembayaran', [METHOD_LABELS[method] ?? method, bank && VA_BANKS[bank].label].filter(Boolean).join(' '));
  drawLine(doc);

  for (const { product_name, quantity, price } of order.items) {
    drawText(doc, product_name, { bold: true });
    drawRow(doc, `${quantity} x ${rupiah(price)}`, rupiah(Number(price) * quantity));
  }
  drawLine(doc);

  drawRow(doc, 'Subtotal', rupiah(order.subtotal));
  if (Number(order.discount) > 0) drawRow(doc, 'Hemat dari promo', rupiah(order.discount));
  if (Number(order.tax_rate) > 0) drawRow(doc, `Pajak ${Number(order.tax_rate).toLocaleString('id-ID')}%`, rupiah(order.tax));
  drawRow(doc, 'Total', rupiah(order.total), { size: 12, bold: true });
  if (order.cash_received !== null) {
    drawRow(doc, 'Uang diterima', rupiah(order.cash_received));
    drawRow(doc, 'Kembalian', rupiah(Number(order.cash_received) - Number(order.total)));
  }
  drawRow(doc, 'Status', 'LUNAS', { bold: true });
  drawLine(doc);

  drawText(doc, 'Terima kasih.', { align: 'center' });
  drawText(doc, 'Dibuat dengan Luma', { size: 7, color: MUTED, align: 'center' });
};

// batas ukuran halaman PDF; hanya dipakai untuk mengukur
const MAX_HEIGHT = 14_400;

/** Struk transaksi yang sudah lunas dalam satu halaman PDF, sepanjang isinya seperti kertas kasir */
export const renderReceipt = async (order: SalesTransaction, branch: Branch): Promise<Buffer> => {
  const { default: PDFDocument } = await import('pdfkit');
  const open = (height: number) => new PDFDocument({ size: [WIDTH, height], margin: 0, info: { Title: `Struk ${order.transaction_no}`, Creator: 'Luma' } });
  const data = order as unknown as SalesTransaction & Relations;

  // tinggi halaman harus diketahui di awal, jadi digambar sekali untuk diukur
  const draft = open(MAX_HEIGHT);
  drawReceipt(draft, data, branch);

  const doc = open(Math.ceil(draft.y) + MARGIN);
  const done = collectPdf(doc);
  drawReceipt(doc, data, branch);
  doc.end();
  return done;
};
