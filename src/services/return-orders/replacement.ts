import type { Transaction } from 'sequelize';
import type DeliveryOrder from '../delivery-orders/model';
import { deliveredQuantity } from '../delivery-orders/repository';
import type ReturnOrder from './model';
import type { ReturnOrderAttributes } from './model';
import { findReturnOrder, updateReturnOrder } from './repository';

/** Per produk: yang masih harus dikirim sebagai pengganti. Kosong kalau semuanya sudah dikirim atau diterima */
export const pendingReplacements = ({ items, replacements }: ReturnOrder, counts: (delivery: DeliveryOrder) => boolean): Map<string, number> => {
  const sent = replacements.filter(counts).flatMap((delivery) => delivery.items);
  return new Map(
    items.flatMap(({ sales_order_item_id, quantity }) => {
      const covered = sent.filter((item) => item.sales_order_item_id === sales_order_item_id).reduce((sum, item) => sum + deliveredQuantity(item), 0);
      return quantity > covered ? [[sales_order_item_id!, quantity - covered] as const] : [];
    })
  );
};

/** Return selesai saat semua penggantinya diterima; yang diterima kurang dikirim lagi dengan DO pengganti berikutnya */
export const finishReplacedReturn = async (id: string, finished: Pick<ReturnOrderAttributes, 'finished_at' | 'finished_by' | 'updated_by'>, t: Transaction): Promise<void> => {
  const current = (await findReturnOrder({ id }, t))!;
  if (pendingReplacements(current, ({ status }) => status === 'received').size > 0) return;
  await updateReturnOrder(id, { ...finished, status: 'done' }, t);
};
