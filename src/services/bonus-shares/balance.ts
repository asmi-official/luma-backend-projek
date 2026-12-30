import { roundQuantity } from '../../utils/quantity';
import { sumReceived } from '../purchase-orders/goods';
import type PurchaseOrder from '../purchase-orders/model';
import type BonusShare from './model';

/** SO yang ditolak atau batal mengembalikan jatahnya */
export const isActive = ({ cancelled_at, sales_order }: Pick<BonusShare, 'cancelled_at' | 'sales_order'>): boolean =>
  !cancelled_at && sales_order?.status !== 'cancelled' && sales_order?.status !== 'rejected';

/** Barang gratis yang sudah datang: bonus yang dijanjikan di PO dan kelebihan kiriman yang dijadikan bonus */
const countArrivedBonus = (order: PurchaseOrder): Map<string, number> => {
  const received = sumReceived(order);
  const extras = order.receipts.flatMap(({ items }) => items);
  return new Map(
    order.items.map(({ id, is_bonus }) => {
      const extra = extras.filter((row) => row.purchase_order_item_id === id).reduce((sum, { bonus_quantity }) => sum + bonus_quantity, 0);
      return [id, roundQuantity((is_bonus ? received.get(id) ?? 0 : 0) + extra)];
    })
  );
};

/**
 * Yang masih bisa dibagikan. Barang dihitung dari yang sudah datang. Potongan baru bisa dibagikan sesudah ada barang yang datang,
 * karena sebelum itu PO-nya masih bisa batal.
 */
export const readBonusBalance = (order: PurchaseOrder) => {
  const active = order.shares.filter(isActive);
  const arrived = countArrivedBonus(order);
  const items = order.items.flatMap(({ id, name, unit, is_bonus }) => {
    const quantity = arrived.get(id)!;
    if (quantity === 0 && !is_bonus) return [];
    const shared = active.filter((share) => share.purchase_order_item_id === id).reduce((sum, share) => sum + share.quantity!, 0);
    return [{ item_id: id, name, unit, arrived: quantity, shared, rest: Math.max(0, roundQuantity(quantity - shared)) }];
  });
  const amount = Number(order.discount_amount);
  const shared = active.reduce((sum, share) => sum + (share.amount ?? 0), 0);
  const isSafe = order.status === 'partial' || order.status === 'received';
  return { items, discount: { amount, shared, rest: isSafe ? Math.max(0, amount - shared) : 0 } };
};

const toShareView = ({ id, item, quantity, amount, customer_name, customer_phone, sales_order, shared_by, created_at }: BonusShare) => ({
  id,
  name: item?.name ?? null,
  unit: item?.unit ?? null,
  quantity,
  amount,
  customer_name,
  customer_phone,
  sales_order,
  shared_by,
  created_at,
});

/** null = PO tanpa bonus dan potongan */
export const toBonusView = (order: PurchaseOrder) => {
  const balance = readBonusBalance(order);
  if (balance.items.length === 0 && balance.discount.amount === 0) return null;
  return { ...balance, shares: order.shares.filter(isActive).map(toShareView) };
};
