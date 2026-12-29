import { checkUrl } from '../../utils/document-check';
import { renderOfficialDocument, writeTime, type OfficialDocument, type Signatory } from '../../utils/official-document';
import { rupiah, writeDay } from '../../utils/pdf';
import type SalesOrderItem from '../sales-order-items/model';
import type SalesOrder from './model';
import { payableTotal, transferredAmount } from './model';

type Seller = { company_name: string; address?: string | null; phone?: string | null };
type InvoiceOrder = Pick<
  SalesOrder,
  | 'so_no' | 'buyer_name' | 'contact_name' | 'contact_phone' | 'address' | 'customer_po_no' | 'note' | 'total' | 'created_at' | 'confirmed_at' | 'confirmed_by'
  | 'paid_at' | 'check_code' | 'transfers'
> & { items: Pick<SalesOrderItem, 'product_name' | 'unit' | 'quantity' | 'price'>[] };
type Payment = { method: string; is_test: boolean } | null;

const buildParties = (order: InvoiceOrder, payment: Payment): OfficialDocument['parties'] => [
  {
    label: 'Kepada',
    name: order.buyer_name,
    lines: [order.contact_name === order.buyer_name ? order.contact_phone : `${order.contact_name}, ${order.contact_phone}`, order.address],
  },
  {
    label: 'Pembayaran',
    name: order.paid_at ? `Lunas ${writeDay(order.paid_at)}` : 'Menunggu pembayaran penuh',
    lines: [payment?.method, payment?.is_test && 'Pembayaran tes, bukan uang asli', order.customer_po_no && `Nomor PO customer: ${order.customer_po_no}`].map((line) => line || null),
  },
];

const unpaidLabel = (order: Pick<SalesOrder, 'transfers'>): string => (transferredAmount(order) > 0 ? 'DIBAYAR SEBAGIAN' : 'BELUM DIBAYAR');

const buildSignatories = ({ buyer_name, contact_name, created_at, confirmed_at, confirmed_by, paid_at, transfers }: InvoiceOrder, company: string): [Signatory, Signatory] => [
  { role: 'Penjual', party: company, mark: { label: 'DITERBITKAN', tone: 'good' }, name: confirmed_by ?? company, note: writeTime(confirmed_at ?? created_at) },
  {
    role: 'Customer',
    party: buyer_name,
    name: contact_name,
    ...(paid_at
      ? { mark: { label: 'DIBAYAR', tone: 'good' as const }, note: writeTime(paid_at) }
      : { mark: { label: unpaidLabel({ transfers }), tone: 'wait' as const }, note: 'Pesanan dikerjakan setelah lunas' }),
  },
];

/** Baru ditransfer sebagian: berapa yang masuk dan berapa sisanya */
export const transferFacts = (order: Pick<SalesOrder, 'paid_at' | 'total' | 'transfers'>): { label: string; value: string }[] => {
  const transferred = transferredAmount(order);
  if (order.paid_at || transferred === 0) return [];
  return [
    { label: 'Sudah ditransfer', value: rupiah(transferred) },
    { label: 'Sisa tagihan', value: rupiah(payableTotal(order) - transferred) },
  ];
};

/** Rekening sengaja tidak dicetak: PDF yang diedit bisa mengalihkan uangnya, sedangkan link tagihan tidak */
const buildFacts = (order: InvoiceOrder, payUrl: string | null): OfficialDocument['facts'] => [
  ...transferFacts(order),
  ...(!order.paid_at && payUrl
    ? [
        { label: 'Bayar di sini', value: payUrl.replace(/^https?:\/\//, ''), link: payUrl },
        { label: 'Penting', value: 'Rekening tujuan yang benar hanya yang tampil di link itu.' },
      ]
    : []),
  ...(order.note ? [{ label: 'Catatan', value: order.note }] : []),
];

/** Invoice satu Sales Order. Sebelum lunas menjadi tagihan dengan link bayar; sesudah lunas menjadi buktinya */
export const renderSalesOrderInvoice = (order: InvoiceOrder, seller: Seller, payment: Payment, payUrl: string | null): Promise<Buffer> =>
  renderOfficialDocument({
    title: 'INVOICE',
    no: order.so_no,
    created_at: order.created_at,
    status: order.paid_at ? { label: 'LUNAS', tone: 'good' } : { label: unpaidLabel(order), tone: 'wait' },
    company: { name: seller.company_name, address: seller.address, phone: seller.phone },
    parties: buildParties(order, payment),
    items: order.items.map(({ product_name, quantity, unit, price }) => ({ name: product_name, quantity, unit, price: Number(price) })),
    total: { label: 'Total', amount: Number(order.total) },
    facts: buildFacts(order, payUrl),
    signatories: { title: 'Kedua pihak', both: buildSignatories(order, seller.company_name) },
    check_url: checkUrl('so', order.check_code),
    closing: `${seller.company_name} dan ${order.buyer_name} memegang dokumen yang sama.`,
  });
