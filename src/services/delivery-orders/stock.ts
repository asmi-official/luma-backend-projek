import type { Transaction } from 'sequelize';
import { ConflictError } from '../../utils/app-error';
import type { ProductPlan } from '../inventory/materials';
import { lockMaterials, parseIsMade, returnMaterials } from '../material-uses/service';
import { toAutoCosts } from '../products/costing';
import { adjustProductStocks, lockProductStocks } from '../products/repository';
import type { Handovers } from './handover';
import type { OrderWithItems } from './lock';
import type DeliveryOrder from './model';

/** Barang di satu DO: `stock_before` kosong kalau stok produknya tidak dipotong */
type DeliveryStock = { stock_before: number | null; made_to_order: boolean; unit_cost: number | null };

/** `plans` = bahan yang dipakai, dicatat sesudah DO-nya tersimpan */
export type TakenStock = { stocks: Map<string, DeliveryStock>; plans: ProductPlan[] };

/**
 * Barang di DO keluar dari stok yang sama dengan Kasir, atau dari bahannya kalau dibuat saat dipesan. Produk yang sudah dihapus tidak punya stok lagi, jadi pesanan lamanya tetap bisa dikirim.
 */
export const takeDeliveryStock = async (order: OrderWithItems, quantities: Map<string, number>, email: string, t: Transaction): Promise<TakenStock> => {
  // SO tes tidak pernah menyentuh stok asli
  if (order.is_test) return { stocks: new Map(), plans: [] };
  const sent = order.items.filter((item) => quantities.has(item.id));
  const products = new Map((await lockProductStocks(sent.map(({ product_id }) => product_id), t)).map((product) => [product.id, product]));
  const tracked = sent.flatMap((item) => {
    const product = products.get(item.product_id);
    return product ? [{ ...item.get(), quantity: quantities.get(item.id)!, stock: product.stock, made_to_order: product.made_to_order, cost: product.auto_cost ? Number(product.cost_price) : null }] : [];
  });
  const made = tracked.filter(({ made_to_order }) => made_to_order);
  const stocked = tracked.filter(({ made_to_order }) => !made_to_order);
  const needed = new Map(made.map(({ product_id, quantity }) => [product_id, quantity]));
  const plans = await lockMaterials(needed, t);

  const short = [
    ...stocked.filter(({ stock, quantity }) => stock < quantity).map((item) => `${item.product_name} tinggal ${item.stock.toLocaleString('id-ID')} ${item.unit}`),
    ...made.flatMap(({ product_id, product_name, quantity, unit }) => {
      const { max } = plans.get(product_id)!;
      return max < quantity ? [`bahan ${product_name} cukup untuk ${max.toLocaleString('id-ID')} ${unit}`] : [];
    }),
  ];
  if (short.length > 0) throw new ConflictError(`Stok kurang: ${short.join(', ')}`);

  await adjustProductStocks(new Map(stocked.map(({ product_id, quantity }) => [product_id, -quantity])), email, t);
  const madeCosts = await toAutoCosts(plans, needed, t);
  return {
    stocks: new Map(
      tracked.map(({ id, product_id, stock, made_to_order, cost }) => [id, { stock_before: made_to_order ? null : stock, made_to_order, unit_cost: madeCosts.get(product_id) ?? cost }])
    ),
    plans: [...plans.values()],
  };
};

/** Yang kembali ke gudang masuk stok lagi. Hanya produk yang dulu memang dipotong saat DO terbit */
export const restockReturned = async (order: OrderWithItems, delivery: DeliveryOrder, handovers: Handovers, email: string, t: Transaction): Promise<void> => {
  const productOf = new Map(order.items.map(({ id, product_id }) => [id, product_id]));
  const returned = delivery.items.flatMap(({ stock_before, sales_order_item_id }) => {
    const { returned_quantity } = handovers.get(sales_order_item_id)!;
    return stock_before !== null && returned_quantity > 0 ? [[productOf.get(sales_order_item_id)!, returned_quantity] as const] : [];
  });
  if (returned.length > 0) await adjustProductStocks(new Map(returned), email, t);
};

/** Bahan produk yang dibuat saat dipesan kembali hanya kalau barangnya belum dibuat */
export const returnDeliveryMaterials = async (delivery: DeliveryOrder, is_made: unknown, email: string, t: Transaction): Promise<void> => {
  const hasMade = delivery.items.some(({ made_to_order }) => made_to_order);
  if (hasMade && !parseIsMade(is_made)) await returnMaterials({ delivery_order_id: delivery.id }, email, t);
};
