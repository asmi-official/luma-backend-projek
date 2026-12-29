import type { Transaction } from 'sequelize';
import { invalid } from '../../utils/app-error';
import { assertUuid } from '../../utils/quantity';
import { readJson } from '../return-orders/validation';
import { requireText } from '../sales-orders/validation';
import { updateDeliveryItems } from './repository';
import type DeliveryOrder from './model';
import type { DeliveryOutcomeInput } from './types';

/** Yang sampai di customer, dan yang kembali ke gudang dalam keadaan baik. Sisanya rusak atau hilang */
type Handover = { received_quantity: number; returned_quantity: number };
export type Handovers = Map<string, Handover>;

const parseCount = (value: unknown, field: string, max: number, message: string): number => {
  const count = Number(value);
  if (value === '' || value === null || !Number.isInteger(count) || count < 0) throw invalid(field, 'Jumlah harus bilangan bulat');
  if (count > max) throw invalid(field, message);
  return count;
};

const eachItem = (value: unknown, delivery: DeliveryOrder, read: (item: Record<string, unknown>, sent: number, path: string) => Handover, fallback: (sent: number) => Handover): Handovers => {
  const items = value === undefined || value === '' ? [] : readJson(value);
  if (!Array.isArray(items)) throw invalid('items', 'Daftar barang tidak bisa dibaca');
  // barang yang tidak disebut memakai jawaban bawaannya
  const result: Handovers = new Map(delivery.items.map(({ sales_order_item_id, quantity }) => [sales_order_item_id, fallback(quantity)]));
  const seen = new Set<string>();
  items.forEach((item, i) => {
    const id = assertUuid(item?.item_id, `items[${i}].item_id`, 'Produk').toLowerCase();
    const sent = delivery.items.find(({ sales_order_item_id }) => sales_order_item_id === id);
    if (!sent) throw invalid(`items[${i}].item_id`, 'Ada produk yang tidak ada di DO ini');
    if (seen.has(id)) throw invalid(`items[${i}].item_id`, 'Produk yang sama tidak boleh dua kali');
    seen.add(id);
    result.set(id, read(item, sent.quantity, `items[${i}]`));
  });
  return result;
};

/** Jumlah yang benar-benar diterima customer. Tanpa isian berarti semuanya diterima */
export const parseHandover = (input: DeliveryOutcomeInput | undefined, delivery: DeliveryOrder): { handovers: Handovers; shortage_reason: string | null } => {
  const handovers = eachItem(
    input?.items,
    delivery,
    (item, sent, path) => {
      const received_quantity = parseCount(item['received'], `${path}.received`, sent, 'Yang diterima tidak boleh lebih dari yang dikirim');
      const missing = sent - received_quantity;
      const returned_quantity = parseCount(item['returned'] ?? 0, `${path}.returned`, missing, 'Yang kembali tidak boleh lebih dari yang tidak diterima');
      return { received_quantity, returned_quantity };
    },
    (sent) => ({ received_quantity: sent, returned_quantity: 0 })
  );
  const isShort = delivery.items.some(({ sales_order_item_id, quantity }) => handovers.get(sales_order_item_id)!.received_quantity < quantity);
  if ([...handovers.values()].every(({ received_quantity }) => received_quantity === 0)) {
    throw invalid('items', 'Kalau tidak ada barang yang diterima, batalkan DO ini');
  }
  return { handovers, shortage_reason: isShort ? requireText(input?.reason, 'reason', 'Alasan kurangnya', 200) : null };
};

/** DO batal: berapa yang benar-benar kembali ke gudang. Tanpa isian berarti semuanya kembali */
export const parseReturned = (input: DeliveryOutcomeInput | undefined, delivery: DeliveryOrder): Handovers =>
  eachItem(
    input?.items,
    delivery,
    (item, sent, path) => ({
      received_quantity: 0,
      returned_quantity: parseCount(item['returned'], `${path}.returned`, sent, 'Yang kembali tidak boleh lebih dari yang dikirim'),
    }),
    (sent) => ({ received_quantity: 0, returned_quantity: sent })
  );

export const saveHandovers = (delivery: DeliveryOrder, handovers: Handovers, t: Transaction): Promise<void> =>
  updateDeliveryItems(
    delivery.items.map(({ id, sales_order_item_id }) => ({ id, ...handovers.get(sales_order_item_id)! })),
    t
  );
