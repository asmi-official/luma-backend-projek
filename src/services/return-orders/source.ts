import type { Transaction, WhereOptions } from 'sequelize';
import sequelize from '../../databases';
import { ConflictError, invalid, NotFoundError } from '../../utils/app-error';
import { refundShare } from '../../utils/discount';
import type { JwtPayload } from '../../utils/jwt';
import { formatPacked } from '../../utils/pack';
import { assertUuid } from '../../utils/quantity';
import { branchScope, resolveOwnerId } from '../access/service';
import { findRemainingBills } from '../customer-credits/repository';
import { lockOwnOrder, pickDelivery, type LockedOrder } from '../delivery-orders/lock';
import type DeliveryOrder from '../delivery-orders/model';
import { deliveredQuantity, findDeliveryOrder, sumQuantities } from '../delivery-orders/repository';
import type SalesOrderItem from '../sales-order-items/model';
import { findReturnableDeliveries, findUnsentOrders, returnedKey, sumReturned, sumUnfulfilled } from './repository';
import type { CreateReturnOrderInput, ReturnOrderListQuery } from './types';

type ListQuery = Pick<ReturnOrderListQuery, 'company_id' | 'search' | 'order_id'>;

const scopeOf = async (requester: JwtPayload, company_id: string | undefined, t: Transaction): Promise<WhereOptions> =>
  branchScope(requester, await resolveOwnerId(requester, t), company_id, t);

/** DO yang bisa dipilih di form, dengan sisa tiap barang yang masih bisa di-return */
export const getReturnableDeliveriesService = async (requester: JwtPayload, { company_id, search }: ListQuery, page: number, limit: number) =>
  sequelize.transaction(async (t) => {
    const { rows, count } = await findReturnableDeliveries(await scopeOf(requester, company_id, t), search?.trim(), page, limit, t);
    const returned = await sumReturned(rows.map(({ id }) => id), t);
    const remaining = await findRemainingBills(rows.map(({ sales_order }) => sales_order.id), t);
    return {
      count,
      rows: rows.map(({ id, do_no, received_at, sales_order, items }) => ({
        id,
        do_no,
        received_at,
        so_no: sales_order.so_no,
        buyer_name: sales_order.buyer_name,
        remaining: remaining.get(sales_order.id) ?? 0,
        items: items.map(({ sales_order_item_id, quantity, received_quantity, sales_order_item: { product_name, unit, pack_unit, pack_size, price } }) => ({
          item_id: sales_order_item_id,
          product_name,
          unit,
          pack_unit,
          pack_size,
          price: Number(price) * refundShare(sales_order),
          rest: deliveredQuantity({ quantity, received_quantity }) - (returned.get(returnedKey(id, sales_order_item_id)) ?? 0),
        })),
      })),
    };
  });

/** Yang belum masuk DO dan belum masuk return lain */
const unsentOf = ({ id, quantity }: Pick<SalesOrderItem, 'id' | 'quantity'>, shipped: Map<string, number>, held: Map<string, number>): number =>
  quantity - (shipped.get(id) ?? 0) - (held.get(id) ?? 0);

const sumShipped = (deliveries: DeliveryOrder[]) => sumQuantities(deliveries, ({ status }) => status !== 'cancelled');

/** SO lunas yang bisa dipilih di form, dengan jumlah tiap barang yang belum dikirim */
export const getUnsentOrdersService = async (requester: JwtPayload, { company_id, search, order_id }: ListQuery, page: number, limit: number) => {
  const id = order_id ? assertUuid(order_id, 'order_id', 'Sales Order') : undefined;
  return sequelize.transaction(async (t) => {
    const { rows, count } = await findUnsentOrders(await scopeOf(requester, company_id, t), { id, keyword: search?.trim() }, page, limit, t);
    const ids = rows.map((row) => row.id);
    const [held, remaining] = [await sumUnfulfilled(ids, t), await findRemainingBills(ids, t)];
    return {
      count,
      rows: rows.map(({ id: sales_order_id, so_no, buyer_name, started_at, items, deliveries, total, discount_amount, balance_amount, note_amount }) => {
        const shipped = sumShipped(deliveries);
        return {
          id: sales_order_id,
          so_no,
          buyer_name,
          started_at,
          remaining: remaining.get(sales_order_id) ?? 0,
          has_shipped: shipped.size > 0,
          items: items.map((item) => ({ item_id: item.id, product_name: item.product_name, unit: item.unit, pack_unit: item.pack_unit, pack_size: item.pack_size, price: Number(item.price) * refundShare({ total, discount_amount, balance_amount, note_amount }), quantity: item.quantity, rest: unsentOf(item, shipped, held) })),
        };
      }),
    };
  });
};

/** Dari mana barangnya: DO untuk yang rusak, SO untuk yang tidak bisa dikirim */
export const lockSource = async (input: CreateReturnOrderInput, requester: JwtPayload, t: Transaction): Promise<{ locked: LockedOrder; delivery: DeliveryOrder | null }> => {
  if (input.kind === 'unfulfilled') return { locked: await lockOwnOrder(assertUuid(input.sales_order_id, 'sales_order_id', 'Sales Order'), requester, t), delivery: null };
  const id = assertUuid(input.delivery_order_id, 'delivery_order_id', 'DO');
  const found = await findDeliveryOrder(id, t);
  if (!found) throw new NotFoundError('DO tidak ditemukan');
  const locked = await lockOwnOrder(found.sales_order_id, requester, t);
  return { locked, delivery: pickDelivery(locked.deliveries, id) };
};

export type ReturnedItem = { item: SalesOrderItem; quantity: number };

/** `own` = jumlah di return ini sendiri, yang boleh dipakai lagi oleh usulan barunya */
const readDamagedRest = async (delivery: DeliveryOrder, own: Map<string, number>, t: Transaction) => {
  if (delivery.status !== 'received') throw new ConflictError('Return hanya untuk DO yang sudah selesai');
  const returned = await sumReturned([delivery.id], t);
  return (id: string): number | null => {
    const sent = delivery.items.find(({ sales_order_item_id }) => sales_order_item_id === id);
    return sent ? deliveredQuantity(sent) - (returned.get(returnedKey(delivery.id, id)) ?? 0) + (own.get(id) ?? 0) : null;
  };
};

const readUnsentRest = async ({ order, status, deliveries }: LockedOrder, own: Map<string, number>, t: Transaction) => {
  if (status !== 'paid') throw new ConflictError('Hanya Sales Order yang sudah berjalan dan belum selesai dikirim yang bisa dikembalikan uangnya');
  const [shipped, held] = [sumShipped(deliveries), await sumUnfulfilled([order.id], t)];
  return (id: string): number | null => {
    const item = order.items.find((row) => row.id === id);
    return item ? unsentOf(item, shipped, held) + (own.get(id) ?? 0) : null;
  };
};

type Source = { locked: LockedOrder; delivery: DeliveryOrder | null };

/** Semua barang dari sumbernya untuk form Ubah Jumlah: isinya sekarang (`quantity`) dan paling banyaknya (`rest`) */
export const readSourceGoods = async ({ locked, delivery }: Source, own: Map<string, number>, t: Transaction) => {
  const restOf = delivery ? await readDamagedRest(delivery, own, t) : await readUnsentRest(locked, own, t);
  return locked.order.items.flatMap(({ id, product_name, unit, pack_unit, pack_size, price }) => {
    const rest = restOf(id);
    return rest === null || rest <= 0 ? [] : [{ item_id: id, name: product_name, unit, pack_unit, pack_size, price: Number(price) * refundShare(locked.order), rest, quantity: own.get(id) ?? 0 }];
  });
};

/** Barang yang dikembalikan, sesudah dipastikan tidak melebihi sisanya. `rest` = barang SO yang tetap dikirim */
export const pickReturnedItems = async ({ locked, delivery }: Source, quantities: Map<string, number>, own: Map<string, number>, t: Transaction): Promise<{ returned: ReturnedItem[]; rest: ReturnedItem[] }> => {
  const { order, status } = locked;
  if (status !== 'paid' && status !== 'sent') throw new ConflictError('Sales Order ini sudah dibatalkan dan uangnya sudah dikembalikan');
  const restOf = delivery ? await readDamagedRest(delivery, own, t) : await readUnsentRest(locked, own, t);
  const returned = [...quantities].map(([id, quantity]) => {
    const item = order.items.find((row) => row.id === id);
    const rest = restOf(id);
    if (!item || rest === null) throw invalid('items', `Ada produk yang tidak ada di ${delivery ? 'DO' : 'Sales Order'} ini`);
    if (quantity > rest) {
      const left = formatPacked(rest, item.unit, item);
      throw new ConflictError(delivery ? `${item.product_name} dari DO ini tinggal ${left} yang bisa dikembalikan` : `${item.product_name} tinggal ${left} yang belum dikirim`);
    }
    return { item, quantity };
  });
  if (delivery) return { returned, rest: [] };
  const rest = order.items.map((item) => ({ item, quantity: restOf(item.id)! - (quantities.get(item.id) ?? 0) })).filter(({ quantity }) => quantity > 0);
  return { returned, rest };
};
