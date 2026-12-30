import { checkUrl } from '../../utils/document-check';
import { renderOfficialDocument, writeTime, type Mark, type OfficialDocument, type Signatory } from '../../utils/official-document';
import { rupiah, writeDay } from '../../utils/pdf';
import { depositOf, describeInstallment, describeTerms, type PaymentTerms } from '../payment-terms/terms';
import type SalesOrderItem from '../sales-order-items/model';
import type SalesOrder from './model';
import { toDeductions, toPricedItems } from './priced-items';
import { billedTotal, isOpenBill, remainingBill, scheduleOf, transferredAmount } from './bill';

type Seller = { company_name: string; address?: string | null; phone?: string | null };
type InvoiceOrder = Pick<
  SalesOrder,
  | 'so_no' | 'discount_amount' | 'balance_amount' | 'buyer_name' | 'contact_name' | 'contact_phone' | 'address' | 'customer_po_no' | 'note' | 'total' | 'created_at' | 'confirmed_at' | 'confirmed_by'
  | 'paid_at' | 'check_code' | 'transfers' | 'status' | 'written_off_at' | 'credit_amount' | 'due_date' | 'deposit_refundable' | 'approved_at' | 'approved_by'
  | keyof PaymentTerms
> & { items: Pick<SalesOrderItem, 'product_name' | 'unit' | 'pack_unit' | 'pack_size' | 'quantity' | 'price' | 'normal_price'>[] };
type Payment = { method: string; is_test: boolean } | null;

const buildParties = (order: InvoiceOrder, payment: Payment): OfficialDocument['parties'] => [
  {
    label: 'Kepada',
    name: order.buyer_name,
    lines: [order.contact_name === order.buyer_name ? order.contact_phone : `${order.contact_name}, ${order.contact_phone}`, order.address],
  },
  {
    label: 'Pembayaran',
    name: order.paid_at ? `Lunas ${writeDay(order.paid_at)}` : order.payment_term === 'full' ? 'Menunggu pembayaran penuh' : describeTerms(order),
    lines: [payment?.method, payment?.is_test && 'Pembayaran tes, bukan uang asli', order.customer_po_no && `Nomor PO customer: ${order.customer_po_no}`].map((line) => line || null),
  },
];

/** Sama dengan pil di layar penjual dan customer */
const billStatus = (order: InvoiceOrder): Mark => {
  if (order.paid_at) return { label: 'LUNAS', tone: 'good' };
  const transferred = transferredAmount(order);
  if (depositOf(order) > 0 && transferred >= depositOf(order)) return { label: 'DP DIBAYAR', tone: 'good' };
  if (transferred > 0) return { label: 'DIBAYAR SEBAGIAN', tone: 'wait' };
  if (order.payment_term === 'tempo' && order.approved_at) return { label: 'TEMPO', tone: 'good' };
  return { label: 'BELUM DIBAYAR', tone: 'wait' };
};

const buildCustomer = (order: InvoiceOrder): Signatory => {
  const base = { role: 'Customer', party: order.buyer_name };
  // syarat DP dan Tempo disetujui dengan nama; Lunas cukup terlihat dari pembayarannya
  if (order.approved_at) return { ...base, name: order.approved_by!, mark: { label: 'DISETUJUI', tone: 'good' }, note: writeTime(order.approved_at) };
  if (order.paid_at) return { ...base, name: order.contact_name, mark: { label: 'DIBAYAR', tone: 'good' }, note: writeTime(order.paid_at) };
  if (order.payment_term !== 'full') return { ...base, name: order.contact_name, mark: { label: 'BELUM DISETUJUI', tone: 'wait' }, note: 'Pesanan dikerjakan setelah disetujui' };
  return { ...base, name: order.contact_name, mark: billStatus(order), note: 'Pesanan dikerjakan setelah lunas' };
};

const buildSignatories = (order: InvoiceOrder, company: string): [Signatory, Signatory] => [
  { role: 'Penjual', party: company, mark: { label: 'DITERBITKAN', tone: 'good' }, name: order.confirmed_by ?? company, note: writeTime(order.confirmed_at ?? order.created_at) },
  buildCustomer(order),
];

type FactOrder = Pick<InvoiceOrder, 'paid_at' | 'total' | 'transfers' | 'status' | 'written_off_at' | 'credit_amount' | 'due_date' | keyof PaymentTerms>;

/** Credit note yang memotong tagihan SO ini, untuk menjelaskan kenapa tagihannya turun */
export type BilledCredit = { note_no: string; reason: string; bill_amount: number };

/** Potongan return dan credit note, uang yang sudah masuk, dan sisanya, selama belum lunas */
export const billFacts = (order: FactOrder, credits: BilledCredit[] = []): { label: string; value: string }[] => {
  const transferred = transferredAmount(order);
  const credit = Number(order.credit_amount);
  const noted = credits.reduce((sum, { bill_amount }) => sum + bill_amount, 0);
  const returned = credit - noted;
  return [
    ...(returned > 0 ? [{ label: 'Potongan return', value: rupiah(returned) }] : []),
    ...credits.filter(({ bill_amount }) => bill_amount > 0).map(({ note_no, reason, bill_amount }) => ({ label: `Credit note ${note_no}`, value: `${rupiah(bill_amount)}, ${reason.toLowerCase()}` })),
    ...(credit > 0 ? [{ label: noted > 0 ? 'Total sesudah potongan' : 'Total sesudah return', value: rupiah(billedTotal(order)) }] : []),
    ...(isOpenBill(order) && transferred > 0 ? [{ label: 'Sudah dibayar', value: rupiah(transferred) }, { label: 'Sisa tagihan', value: rupiah(remainingBill(order)) }] : []),
  ];
};

const termFacts = (order: InvoiceOrder): OfficialDocument['facts'] => {
  if (order.payment_term === 'full') return [];
  return [
    ...scheduleOf(order).map((installment) => ({ label: installment.label, value: describeInstallment(installment) })),
    ...(depositOf(order) > 0 ? [{ label: 'Kalau customer batal', value: order.deposit_refundable ? 'DP dikembalikan' : 'DP tidak dikembalikan' }] : []),
  ];
};

/** Rekening sengaja tidak dicetak: PDF yang diedit bisa mengalihkan uangnya, sedangkan link tagihan tidak */
const buildFacts = (order: InvoiceOrder, payUrl: string | null, credits: BilledCredit[]): OfficialDocument['facts'] => [
  ...termFacts(order),
  ...billFacts(order, credits),
  ...(!order.paid_at && payUrl
    ? [
        { label: 'Bayar di sini', value: payUrl.replace(/^https?:\/\//, ''), link: payUrl },
        { label: 'Penting', value: 'Rekening tujuan yang benar hanya yang tampil di link itu.' },
      ]
    : []),
  ...(order.note ? [{ label: 'Catatan', value: order.note }] : []),
];

/** Invoice satu Sales Order. Sebelum lunas menjadi tagihan dengan link bayar; sesudah lunas menjadi buktinya */
export const renderSalesOrderInvoice = (order: InvoiceOrder, seller: Seller, payment: Payment, payUrl: string | null, credits: BilledCredit[] = []): Promise<Buffer> =>
  renderOfficialDocument({
    title: 'INVOICE',
    no: order.so_no,
    created_at: order.created_at,
    status: billStatus(order),
    company: { name: seller.company_name, address: seller.address, phone: seller.phone },
    parties: buildParties(order, payment),
    items: toPricedItems(order.items),
    deductions: toDeductions(order),
    total: { label: 'Total', amount: Number(order.total) },
    facts: buildFacts(order, payUrl, credits),
    signatories: { title: 'Kedua pihak', both: buildSignatories(order, seller.company_name) },
    check_url: checkUrl('so', order.check_code),
    closing: `${seller.company_name} dan ${order.buyer_name} memegang dokumen yang sama.`,
  });
