import { checkUrl } from '../../utils/document-check';
import { renderOfficialDocument } from '../../utils/official-document';
import { rupiah, writeDay } from '../../utils/pdf';
import { formatQuantity } from '../../utils/quantity';
import type PurchaseOrder from '../purchase-orders/model';
import { isActive, readBonusBalance } from './balance';

/**
 * Yang boleh dilihat supplier: SO mana, siapa, dan berapa. Harga jual, nomor WhatsApp, dan alamat customer tidak pernah ikut.
 * Yang disimpan sendiri atau masih menunggu SO tidak dilaporkan.
 */
export const toBonusReport = (order: PurchaseOrder) =>
  order.shares.flatMap((share) => {
    const { id, customer_name, sales_order, created_at, item, quantity, amount } = share;
    if (!sales_order || !isActive(share)) return [];
    return [{ id, so_no: sales_order.so_no, customer: customer_name, shared_at: created_at, name: item?.name ?? null, unit: item?.unit ?? null, quantity, amount }];
  });

export const bonusReportFileName = ({ po_no }: Pick<PurchaseOrder, 'po_no'>): string => `Laporan-Bonus-${po_no.replace(/\//g, '-')}.pdf`;

export const renderBonusReport = (order: PurchaseOrder): Promise<Buffer> => {
  const { company, supplier_name, supplier_contact, supplier_phone, po_no, approved_at, check_code } = order;
  const { items, discount } = readBonusBalance(order);
  const rows = toBonusReport(order);
  const reported = (id: string | null) => order.shares.filter((share) => share.purchase_order_item_id === id && rows.some((row) => row.id === share.id)).reduce((sum, { quantity, amount }) => sum + (quantity ?? amount ?? 0), 0);
  return renderOfficialDocument({
    title: 'LAPORAN BONUS',
    no: po_no,
    created_at: new Date(),
    status: { label: 'TERCATAT', tone: 'good' },
    company: { name: company.company_name, address: company.address, phone: company.phone },
    parties: [
      { label: 'Kepada', name: supplier_name, lines: [`${supplier_contact}, ${supplier_phone}`] },
      { label: 'Asal bonus', name: 'Purchase Order', lines: [po_no] },
    ],
    items: [],
    table: {
      columns: [
        { label: 'Sales Order', share: 27 },
        { label: 'Customer', share: 25 },
        { label: 'Tanggal', share: 20 },
        { label: 'Bonus', share: 28, align: 'right' },
      ],
      rows: rows.map(({ so_no, customer, shared_at, name, unit, quantity, amount }) => [so_no, customer, writeDay(shared_at), name ? `${name}, ${formatQuantity(quantity!)} ${unit}` : `Potongan ${rupiah(amount!)}`]),
    },
    facts: [
      ...items.map(({ item_id, name, unit, arrived }) => ({ label: 'Dibagikan', value: `${name}, ${formatQuantity(reported(item_id))} dari ${formatQuantity(arrived)} ${unit}` })),
      ...(discount.amount > 0 ? [{ label: 'Dibagikan', value: `Potongan ${rupiah(reported(null))} dari ${rupiah(discount.amount)}` }] : []),
    ],
    check_url: approved_at ? checkUrl('po', check_code) : null,
    closing: 'Laporan ini hanya untuk diketahui. Tidak ada yang ditagihkan lagi, karena bonusnya sudah diberikan lewat PO.',
  });
};
