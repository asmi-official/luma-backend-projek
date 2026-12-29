import type { Transaction } from 'sequelize';
import { readAvailableStocks } from '../products/makeable';
import { sumRunningQuantities } from '../productions/repository';
import type SalesOrder from './model';
import { sumOutstanding } from './repository';

/**
 * Untuk layar penjual: stok sekarang di setiap barang SO, kosong kalau produknya sudah dihapus. Pembeli tidak melihatnya.
 * Kasir tetap boleh menjual stok yang sudah dipesan, dan beberapa SO berbagi stok yang sama. Karena itu yang belum
 * dikirim (`outstanding`) dihitung dari semua SO lunas, supaya kekurangannya terlihat sebelum DO ditolak.
 */
export const withStock = async (orders: SalesOrder[], t: Transaction) => {
  const ids = [...new Set(orders.flatMap(({ items }) => items.map(({ product_id }) => product_id)))];
  const stockOf = await readAvailableStocks(ids, t);
  const outstanding = await sumOutstanding(ids, t);
  const running = await sumRunningQuantities(ids, t);
  return orders.map((order) => ({
    ...(order.toJSON() as unknown as SalesOrder),
    items: order.items.map((item) => ({
      ...item.toJSON(),
      ...stockOf(item.product_id),
      outstanding: outstanding.get(item.product_id) ?? 0,
      in_production: running.get(item.product_id) ?? 0,
    })),
  }));
};
