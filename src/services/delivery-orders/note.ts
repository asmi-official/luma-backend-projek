import { checkUrl } from '../../utils/document-check';
import { renderOfficialDocument, writeTime, type OfficialDocument } from '../../utils/official-document';
import { formatPacked, type Pack } from '../../utils/pack';
import type SalesOrderItem from '../sales-order-items/model';
import type SalesOrder from '../sales-orders/model';
import type DeliveryOrder from './model';
import { deliveredQuantity } from './repository';

type Seller = { company_name: string; address?: string | null; phone?: string | null };
type NoteOrder = Pick<SalesOrder, 'so_no' | 'buyer_name' | 'contact_phone' | 'customer_po_no'> & { items: Pick<SalesOrderItem, 'id' | 'product_name' | 'unit' | 'pack_unit' | 'pack_size'>[] };

/** Tanpa harga, karena surat jalan dibaca sopir dan bagian gudang customer. Sesudah diterima, jumlahnya yang benar-benar diterima */
export const shippedItems = (order: Pick<NoteOrder, 'items'>, delivery: DeliveryOrder): ({ name: string; quantity: number; unit: string } & Pack)[] =>
  order.items.flatMap(({ id, product_name, unit, pack_unit, pack_size }) => {
    const item = delivery.items.find(({ sales_order_item_id }) => sales_order_item_id === id);
    return item ? [{ name: product_name, quantity: delivery.status === 'received' ? deliveredQuantity(item) : item.quantity, unit, pack_unit, pack_size }] : [];
  });

/** Barang yang diterima customer kurang dari yang dikirim */
export const shortageFacts = (order: Pick<NoteOrder, 'items'>, { status, items, shortage_reason }: DeliveryOrder): { label: string; value: string }[] => {
  if (status !== 'received') return [];
  const short = order.items.flatMap(({ id, product_name, unit, pack_unit, pack_size }) => {
    const item = items.find(({ sales_order_item_id }) => sales_order_item_id === id);
    if (!item || deliveredQuantity(item) >= item.quantity) return [];
    const pack = { pack_unit, pack_size };
    return [`${product_name}: dikirim ${formatPacked(item.quantity, unit, pack)}, diterima ${formatPacked(deliveredQuantity(item), unit, pack)}`];
  });
  if (short.length === 0) return [];
  return [{ label: 'Diterima kurang', value: short.join('; ') }, ...(shortage_reason ? [{ label: 'Alasan', value: shortage_reason }] : [])];
};

const buildParties = (order: NoteOrder, delivery: DeliveryOrder): OfficialDocument['parties'] => {
  const { recipient_name, address, courier, sender_name, driver_phone, vehicle_no, return_order } = delivery;
  return [
    {
      label: 'Dikirim ke',
      name: order.buyer_name,
      lines: [recipient_name === order.buyer_name ? order.contact_phone : `${recipient_name}, ${order.contact_phone}`, address],
    },
    {
      label: 'Untuk',
      name: order.so_no,
      lines: [
        order.customer_po_no && `Nomor PO customer: ${order.customer_po_no}`,
        return_order && `Barang pengganti untuk return ${return_order.return_no}`,
        courier && `Lewat ${courier}`,
        courier && [sender_name, driver_phone, vehicle_no].filter(Boolean).join(', '),
      ],
    },
  ];
};

/** Selama dikirim, kertasnya ditandatangani kedua pihak */
const buildUnsigned = (order: NoteOrder, { sender_name, recipient_name, issued_by }: DeliveryOrder, company: string) => ({
  status: { label: 'DALAM PENGIRIMAN', tone: 'wait' as const },
  writing_box: 'Barang sudah diterima dalam jumlah dan keadaan baik. Catatan penerima:',
  signatories: {
    title: 'Tanda tangan kedua pihak',
    both: [
      { role: 'Pengirim', party: company, mark: null, name: sender_name ?? 'Nama jelas' },
      { role: 'Penerima', party: order.buyer_name, mark: null, name: recipient_name },
    ] as NonNullable<OfficialDocument['signatories']>['both'],
  },
  closing: `${issued_by ? `Diterbitkan oleh ${issued_by}. ` : ''}Cetak 2 lembar: 1 untuk penerima, 1 untuk pengirim.`,
});

/** Sesudah diterima, tanda tangannya sudah tersimpan sebagai foto */
const buildReceived = (order: NoteOrder, { sender_name, recipient_name, issued_by, created_at, received_at }: DeliveryOrder, company: string) => ({
  status: { label: 'DITERIMA', tone: 'good' as const },
  signatories: {
    title: 'Kedua pihak',
    both: [
      { role: 'Pengirim', party: company, mark: { label: 'DITERBITKAN', tone: 'good' }, name: issued_by ?? company, position: sender_name ? `Dibawa ${sender_name}` : undefined, note: writeTime(created_at) },
      { role: 'Penerima', party: order.buyer_name, mark: { label: 'DITERIMA', tone: 'good' }, name: recipient_name, position: 'Foto bertanda tangan tersimpan di Luma', note: writeTime(received_at!) },
    ] as NonNullable<OfficialDocument['signatories']>['both'],
  },
  closing: `${company} dan ${order.buyer_name} memegang dokumen yang sama.`,
});

export const noteFileName = ({ do_no, status }: DeliveryOrder): string => `Surat-Jalan-${do_no.replace(/\//g, '-')}${status === 'received' ? '-DITERIMA' : ''}.pdf`;

/** Surat jalan satu DO, A4 */
export const renderDeliveryNote = (order: NoteOrder, delivery: DeliveryOrder, seller: Seller): Promise<Buffer> =>
  renderOfficialDocument({
    title: 'SURAT JALAN',
    no: delivery.do_no,
    created_at: delivery.created_at,
    company: { name: seller.company_name, address: seller.address, phone: seller.phone },
    parties: buildParties(order, delivery),
    items: shippedItems(order, delivery),
    facts: shortageFacts(order, delivery),
    check_url: checkUrl('do', delivery.check_code),
    ...(delivery.status === 'received' ? buildReceived : buildUnsigned)(order, delivery, seller.company_name),
  });
