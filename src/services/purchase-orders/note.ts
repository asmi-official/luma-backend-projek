import { checkUrl } from '../../utils/document-check';
import { renderOfficialDocument, writeTime, type Mark, type OfficialDocument, type Signatory } from '../../utils/official-document';
import { writeDay } from '../../utils/pdf';
import { describeInstallment } from '../payment-terms/terms';
import { termSchedule } from './bill';
import type PurchaseOrder from './model';

const describe = ({ status, approved_at }: PurchaseOrder): Mark => {
  if (status === 'cancelled') return { label: 'DIBATALKAN', tone: 'bad' };
  if (approved_at) return { label: 'RESMI', tone: 'good' };
  // supplier yang lupa menekan setuju tetap bisa mengirim barangnya
  return status === 'received' ? { label: 'BARANG DITERIMA', tone: 'good' } : { label: 'MENUNGGU SUPPLIER', tone: 'wait' };
};

const buildSupplier = ({ supplier_name, supplier_contact, approved_at, approved_by }: PurchaseOrder): Signatory => ({
  role: 'Supplier',
  party: supplier_name,
  ...(approved_at
    ? { mark: { label: 'DISETUJUI', tone: 'good' }, name: approved_by!, note: `${writeTime(approved_at)}, lewat link` }
    : { mark: { label: 'MENUNGGU', tone: 'wait' }, name: supplier_contact, note: 'Belum disetujui' }),
});

const buildParties = (order: PurchaseOrder): OfficialDocument['parties'] => [
  { label: 'Supplier', name: order.supplier_name, lines: [`${order.supplier_contact}, ${order.supplier_phone}`, order.supplier_address] },
  { label: 'Dikirim ke', name: order.company.company_name, lines: [order.delivery_address, `Dibutuhkan ${writeDay(new Date(order.needed_date))}`] },
];

/** Isi tabel dokumen PO: bonusnya ditulis Rp 0, supaya supplier ikut menyetujuinya */
export const toDocumentItems = ({ items }: PurchaseOrder) =>
  items.map(({ name, quantity, unit, pack_unit, pack_size, price, is_bonus }) => ({ name: is_bonus ? `${name} (bonus, gratis)` : name, quantity, unit, pack_unit, pack_size, price }));

const toDeductions = ({ total, discount_amount }: PurchaseOrder): OfficialDocument['deductions'] => {
  const discount = Number(discount_amount);
  return discount > 0 ? [{ label: 'Subtotal', amount: total + discount }, { label: 'Potongan dari supplier', amount: -discount }] : [];
};

export const noteFileName = ({ po_no, approved_at }: Pick<PurchaseOrder, 'po_no' | 'approved_at'>): string => `Purchase-Order-${po_no.replace(/\//g, '-')}${approved_at ? '-RESMI' : ''}.pdf`;

/** PO untuk supplier, A4 */
export const renderPurchaseOrder = (order: PurchaseOrder): Promise<Buffer> => {
  const { company, approved_at } = order;
  return renderOfficialDocument({
    title: 'PURCHASE ORDER',
    no: order.po_no,
    created_at: order.created_at,
    status: describe(order),
    company: { name: company.company_name, address: company.address, phone: company.phone },
    parties: buildParties(order),
    items: toDocumentItems(order),
    deductions: toDeductions(order),
    total: { label: 'Total', amount: order.total },
    facts: [
      ...(order.payment_term === 'full' ? [] : termSchedule(order).map((row) => ({ label: row.label, value: describeInstallment({ ...row, paid_at: null }) }))),
      { label: 'Dibayar ke', value: `${order.bank_name} ${order.bank_account_no} a.n. ${order.bank_account_name}` },
      { label: 'Catatan', value: [order.note, 'Cantumkan nomor PO ini di surat jalan'].filter(Boolean).join('. ') },
    ],
    signatories: {
      title: 'Persetujuan kedua pihak',
      both: [{ role: 'Pembeli', party: company.company_name, mark: { label: 'DISETUJUI', tone: 'good' }, name: order.issued_by, note: writeTime(order.created_at) }, buildSupplier(order)],
    },
    check_url: approved_at ? checkUrl('po', order.check_code) : null,
    closing: approved_at
      ? `Disetujui secara digital, jadi tidak perlu tanda tangan basah. ${company.company_name} dan ${order.supplier_name} memegang dokumen yang sama.`
      : 'Dokumen ini menjadi resmi setelah disetujui supplier.',
  });
};
