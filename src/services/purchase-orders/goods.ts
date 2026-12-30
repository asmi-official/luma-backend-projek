import type PurchaseOrder from './model';

const round2 = (value: number): number => Math.round(value * 100) / 100;

/** Jumlah per barang PO dari semua kedatangan. Barang pengganti return tidak dihitung, karena bukan bagian yang dipesan */
export const sumReceived = ({ receipts }: Pick<PurchaseOrder, 'receipts'>, { withReplacements = false } = {}): Map<string, number> => {
  const totals = new Map<string, number>();
  for (const { purchase_order_item_id, quantity } of receipts.filter(({ return_order_id }) => withReplacements || !return_order_id).flatMap(({ items }) => items)) {
    totals.set(purchase_order_item_id, round2((totals.get(purchase_order_item_id) ?? 0) + quantity));
  }
  return totals;
};

/** Barang yang sudah datang dengan harga PO-nya */
export const receivedLines = (order: PurchaseOrder) => {
  const received = sumReceived(order);
  return order.items.flatMap(({ id, name, unit, pack_unit, pack_size, price }) => (received.get(id) ? [{ name, unit, pack_unit, pack_size, price, quantity: received.get(id)! }] : []));
};

/** Sesudah sisanya diputuskan tidak dikirim, yang dibayar hanya barang yang datang */
export const billedLines = (order: PurchaseOrder) => (order.closed_at ? receivedLines(order) : order.items);
