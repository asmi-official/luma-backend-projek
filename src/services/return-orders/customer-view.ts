import type ReturnOrder from './model';

/** Barang yang tidak jadi dikirim, seperti yang dilihat customer di tagihannya. Tanpa id, karena id membuka halaman persetujuan dan rekeningnya */
export const toCustomerReturns = (returns: ReturnOrder[]) =>
  returns
    .filter(({ kind, status }) => kind === 'unfulfilled' && status !== 'cancelled')
    .map(({ return_no, status, refund_amount, offset_amount, items }) => ({
      return_no,
      status,
      refund_amount,
      offset_amount,
      items: items.map(({ sales_order_item_id, quantity }) => ({ sales_order_item_id, quantity })),
    }));
