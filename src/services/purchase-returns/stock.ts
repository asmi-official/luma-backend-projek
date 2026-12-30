import type { Transaction } from 'sequelize';
import type { JwtPayload } from '../../utils/jwt';
import { restoreStock, takeStock } from '../inventory/stock';
import type PurchaseOrder from '../purchase-orders/model';
import { findPurchaseOrder } from '../purchase-orders/repository';
import type ReturnOrder from '../return-orders/model';

/** Barang PO yang dikembalikan, dengan stok masuknya dari semua kedatangan barang itu */
const readGoods = ({ items }: ReturnOrder, order: PurchaseOrder) =>
  items.map(({ purchase_order_item_id, quantity }) => {
    const { name, unit, unit_id, products, price, pack_unit, pack_size } = order.items.find(({ id }) => id === purchase_order_item_id)!;
    const received = order.receipts.flatMap((receipt) => receipt.items).filter((row) => row.purchase_order_item_id === purchase_order_item_id);
    return { name, unit, unit_id, products, quantity, unit_cost: price, pack_unit, pack_size, inventory_ids: received.flatMap(({ inventory_id }) => inventory_id ?? []) };
  });

/** Barangnya kembali ke supplier. PO-nya sudah dikunci pemanggil */
export const takeReturnedStock = async (current: ReturnOrder, email: string, t: Transaction): Promise<void> => {
  const order = await findPurchaseOrder({ id: current.purchase_order_id }, t);
  await takeStock(readGoods(current, order!), email, t);
};

/** Barangnya tidak jadi dikembalikan, jadi masuk stok lagi */
export const restoreReturnedStock = async (current: ReturnOrder, order: PurchaseOrder, { user_id, email }: JwtPayload, t: Transaction): Promise<void> => {
  const { company_id, owner_id } = order;
  await restoreStock(readGoods(current, order), { company_id, owner_id, user_id, email, notes: `Batal ${current.return_no}` }, t);
};
