import type { Transaction } from 'sequelize';
import { readAvailableStocks } from '../products/makeable';
import type SalesOrder from './model';

/** Untuk layar penjual: stok sekarang di setiap barang SO, kosong kalau produknya sudah dihapus. Pembeli tidak melihatnya */
export const withStock = async (orders: SalesOrder[], t: Transaction) => {
  const stockOf = await readAvailableStocks(orders.flatMap(({ items }) => items.map(({ product_id }) => product_id)), t);
  return orders.map((order) => ({
    ...(order.toJSON() as unknown as SalesOrder),
    items: order.items.map((item) => ({ ...item.toJSON(), ...stockOf(item.product_id) })),
  }));
};
