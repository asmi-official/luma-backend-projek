import { findCompanyById } from '../company/repository';
import type { DocumentCheck } from '../document-checks/types';
import { findSalesOrders } from '../sales-orders/repository';
import type { OrderWithItems } from './lock';
import type { DeliveryOrderStatus } from './model';
import { shippedItems, shortageFacts } from './note';
import { findDeliveryOrderByCheckCode } from './repository';

const STATES: Record<DeliveryOrderStatus, Pick<DocumentCheck, 'state' | 'status'>> = {
  shipping: { state: 'pending', status: 'sedang dikirim' },
  checking: { state: 'pending', status: 'sedang dicek' },
  received: { state: 'official', status: 'tercatat diterima' },
  cancelled: { state: 'cancelled', status: 'sudah dibatalkan' },
};

/** Surat jalan seperti yang tersimpan, tanpa harga, untuk yang memindai QR-nya */
export const checkDeliveryOrder = async (check_code: string): Promise<DocumentCheck | null> => {
  const delivery = await findDeliveryOrderByCheckCode(check_code);
  if (!delivery) return null;
  const [order] = (await findSalesOrders({ id: delivery.sales_order_id })) as OrderWithItems[];
  const issuer = (await findCompanyById(delivery.company_id))?.company_name ?? '-';
  return {
    title: 'Surat jalan',
    no: delivery.do_no,
    ...STATES[delivery.status],
    issuer,
    facts: [
      { label: 'Pengirim', value: issuer },
      { label: 'Penerima', value: order!.buyer_name },
      { label: 'Untuk', value: order!.so_no },
      ...(delivery.return_order ? [{ label: 'Pengganti return', value: delivery.return_order.return_no }] : []),
      ...shortageFacts(order!, delivery),
    ],
    items: shippedItems(order!, delivery),
    events: [
      { label: 'Diterbitkan', at: delivery.created_at },
      ...(delivery.received_at ? [{ label: 'Diterima', at: delivery.received_at }] : []),
      ...(delivery.cancelled_at ? [{ label: 'Dibatalkan', at: delivery.cancelled_at }] : []),
    ],
  };
};
