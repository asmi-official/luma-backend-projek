import { checkUrl } from '../../utils/document-check';
import { renderOfficialDocument, writeTime, type Mark, type OfficialDocument, type Signatory } from '../../utils/official-document';
import type PurchaseOrder from '../purchase-orders/model';
import type SalesOrder from '../sales-orders/model';
import type Company from '../company/model';
import { rupiah } from '../../utils/pdf';
import { lastProposal } from './agreement';
import type ReturnOrder from './model';
import { cashOf } from './offset';

/** Dibaca dengan findReturnForDocument */
export type ReturnForDocument = ReturnOrder & {
  company: Pick<Company, 'company_name' | 'address' | 'phone'>;
  sales_order: Pick<SalesOrder, 'so_no' | 'buyer_name' | 'contact_name' | 'contact_phone' | 'address'> | null;
  purchase_order: Pick<PurchaseOrder, 'po_no' | 'supplier_name' | 'supplier_contact' | 'supplier_phone' | 'supplier_address'> | null;
  delivery_order: { do_no: string } | null;
};

/** Isi return yang sama untuk kedua tipe, supaya PDF, WhatsApp, link, dan halaman ceknya tidak pernah berbeda */
export const describeReturn = (row: ReturnForDocument) => {
  const { sales_order: sale, purchase_order: purchase, company, delivery_order } = row;
  return {
    seller: company.company_name,
    party: sale
      ? { role: 'Customer', name: sale.buyer_name, contact: sale.contact_name, phone: sale.contact_phone, address: sale.address }
      : { role: 'Supplier', name: purchase!.supplier_name, contact: purchase!.supplier_contact, phone: purchase!.supplier_phone, address: purchase!.supplier_address },
    source_no: sale?.so_no ?? purchase!.po_no,
    delivery_no: delivery_order?.do_no ?? null,
    items: row.items.map(({ quantity, sales_order_item, purchase_order_item }) => {
      const { unit, pack_unit, pack_size, price } = sales_order_item ?? purchase_order_item;
      return { name: sales_order_item?.product_name ?? purchase_order_item.name, unit, pack_unit, pack_size, quantity, price: Number(price) };
    }),
    amount: row.refund_amount === null ? null : Number(row.refund_amount),
    proposed: lastProposal(row) ?? { by: row.issued_by, at: row.created_at.toISOString(), rest: undefined },
  };
};

const RESOLUTIONS = { replacement: 'Barang pengganti tanpa tagihan', refund: 'Uang kembali' } as const;

/** Uangnya memotong tagihan yang belum dibayar dulu, dan hanya selebihnya yang ditransfer */
export const describeResolution = (row: ReturnForDocument): string => {
  const offset = Number(row.offset_amount);
  if (row.resolution === 'replacement' || offset === 0) return RESOLUTIONS[row.resolution];
  return `Memotong tagihan ${row.sales_order?.so_no ?? row.purchase_order!.po_no} ${rupiah(offset)}`;
};

const buildFacts = (row: ReturnForDocument, rest: string | undefined): OfficialDocument['facts'] => [
  { label: row.kind === 'damaged' ? 'Barang rusak' : 'Tidak bisa dipenuhi', value: row.reason },
  { label: 'Penyelesaian', value: describeResolution(row) },
  ...(Number(row.offset_amount) > 0 && cashOf(row) > 0 ? [{ label: 'Ditransfer', value: rupiah(cashOf(row)) }] : []),
  ...(rest ? [{ label: 'Tetap dikirim', value: rest }] : []),
  ...(row.refund_account ? [{ label: 'Ditransfer ke', value: row.refund_account }] : []),
  ...(row.cancel_reason ? [{ label: 'Alasan batal', value: row.cancel_reason }] : []),
];

const AGREED: Mark = { label: 'DISETUJUI', tone: 'good' };

const buildStatus = ({ status, approved_at }: ReturnForDocument): Mark => {
  if (status === 'cancelled') return { label: 'DIBATALKAN', tone: 'bad' };
  return approved_at ? { label: 'RESMI', tone: 'good' } : { label: 'USULAN, BELUM RESMI', tone: 'wait' };
};

const buildOtherSide = ({ approved_by, approved_at, approval_recorded_by }: ReturnForDocument, { role, name, contact }: ReturnType<typeof describeReturn>['party']): Signatory => {
  const side = { role, party: name };
  if (!approved_at) return { ...side, mark: { label: 'BELUM MENYETUJUI', tone: 'wait' }, name: contact };
  const position = approval_recorded_by ? `Buktinya dicatat ${approval_recorded_by}` : `Perwakilan ${role.toLowerCase()}`;
  return { ...side, mark: AGREED, name: approved_by!, position, note: writeTime(approved_at) };
};

const buildClosing = ({ approved_at, status }: ReturnForDocument, seller: string, party: string): string => {
  if (status === 'cancelled') return 'Return ini sudah dibatalkan, jadi dokumen ini tidak berlaku lagi.';
  return approved_at
    ? `Disetujui secara digital, jadi tidak perlu tanda tangan basah. ${seller} dan ${party} memegang dokumen yang sama.`
    : 'Dokumen ini baru berlaku setelah disetujui kedua pihak.';
};

export const documentFileName = ({ return_no, status, approved_at }: ReturnForDocument): string =>
  `Return-${return_no.replace(/\//g, '-')}${status === 'cancelled' ? '-BATAL' : approved_at ? '-RESMI' : '-USULAN'}.pdf`;

/** Satu return antara usaha dan customer atau supplier-nya, A4 */
export const renderReturnDocument = (row: ReturnForDocument): Promise<Buffer> => {
  const { seller, party, source_no, delivery_no, items, amount, proposed } = describeReturn(row);
  return renderOfficialDocument({
    title: row.type === 'sales' ? 'RETURN PENJUALAN' : 'RETURN PEMBELIAN',
    no: row.return_no,
    created_at: row.created_at,
    status: buildStatus(row),
    company: { name: seller, address: row.company.address, phone: row.company.phone },
    parties: [
      { label: 'Kepada', name: party.name, lines: [party.contact === party.name ? party.phone : `${party.contact}, ${party.phone}`, party.address] },
      { label: 'Untuk', name: source_no, lines: [delivery_no && `Dikirim dengan ${delivery_no}`] },
    ],
    items,
    total: { label: amount === null ? 'Nilai barang' : Number(row.offset_amount) > 0 ? 'Nilai return' : 'Uang dikembalikan', amount: amount ?? Math.round(items.reduce((sum, { quantity, price }) => sum + quantity * price, 0)) },
    facts: buildFacts(row, proposed.rest),
    signatories: {
      title: 'Persetujuan kedua pihak',
      both: [
        { role: row.type === 'sales' ? 'Penjual' : 'Pembeli', party: seller, mark: AGREED, name: proposed.by, note: writeTime(new Date(proposed.at)) },
        buildOtherSide(row, party),
      ],
    },
    check_url: row.approved_at ? checkUrl('rt', row.check_code) : null,
    closing: buildClosing(row, seller, party.name),
  });
};
