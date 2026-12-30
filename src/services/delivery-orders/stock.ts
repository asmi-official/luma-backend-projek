import type { Transaction } from 'sequelize';
import { ConflictError } from '../../utils/app-error';
import type { ProductPlan } from '../inventory/materials';
import { lockMaterials, parseIsMade, recordMaterialUses, returnMaterials, returnWholeMaterials } from '../material-uses/service';
import { toAutoCosts, toUnitCost } from '../products/costing';
import { adjustProductStocks, lockProductStocks } from '../products/repository';
import { toWholeMaterials } from '../sales-orders/goods-stock';
import type { Handovers } from './handover';
import type { OrderWithItems } from './lock';
import type DeliveryOrder from './model';

/** Karton dan botol lepas dari produk yang sama adalah dua baris SO yang memotong satu stok */
const sumByProduct = (rows: { product_id: string; quantity: number }[]): Map<string, number> => {
  const totals = new Map<string, number>();
  for (const { product_id, quantity } of rows) totals.set(product_id, (totals.get(product_id) ?? 0) + quantity);
  return totals;
};

type Demand = { product_id: string; product_name: string; unit: string; quantity: number };

/** Satu baris per produk, supaya kekurangannya disebut sekali */
const mergeDemand = <Row extends Demand>(rows: Row[]): Row[] => {
  const totals = sumByProduct(rows);
  return [...new Map(rows.map((row) => [row.product_id, { ...row, quantity: totals.get(row.product_id)! }])).values()];
};

/** Stok sebelum tiap baris: baris kedua dari produk yang sama mulai dari sisa baris pertamanya */
const readStocksBefore = (rows: (Demand & { id: string; stock: number })[]): Map<string, number> => {
  const taken = new Map<string, number>();
  return new Map(
    rows.map(({ id, product_id, stock, quantity }) => {
      const before = taken.get(product_id) ?? 0;
      taken.set(product_id, before + quantity);
      return [id, stock - before];
    })
  );
};

/** Barang di satu DO: `stock_before` kosong kalau stok produknya tidak dipotong */
type DeliveryStock = { stock_before: number | null; made_to_order: boolean; unit_cost: number | null };

/** `plans` = bahan untuk membuat produknya, `bonuses` = bahan yang dikirim apa adanya per baris SO. Keduanya dicatat sesudah DO-nya tersimpan */
export type TakenStock = { stocks: Map<string, DeliveryStock>; plans: ProductPlan[]; bonuses: Map<string, ProductPlan> };

/**
 * Barang di DO keluar dari stok yang sama dengan Kasir, atau dari bahannya kalau dibuat saat dipesan. Produk yang sudah dihapus tidak punya stok lagi, jadi pesanan lamanya tetap bisa dikirim.
 */
export const takeDeliveryStock = async (order: OrderWithItems, quantities: Map<string, number>, email: string, t: Transaction): Promise<TakenStock> => {
  // SO tes tidak pernah menyentuh stok asli
  if (order.is_test) return { stocks: new Map(), plans: [], bonuses: new Map() };
  const sent = order.items.filter((item) => quantities.has(item.id));
  const products = new Map((await lockProductStocks(sent.flatMap(({ product_id }) => product_id ?? []), t)).map((product) => [product.id, product]));
  const tracked = sent.flatMap((item) => {
    const product = products.get(item.product_id ?? '');
    return product ? [{ ...item.get(), product_id: product.id, quantity: quantities.get(item.id)!, stock: product.stock, made_to_order: product.made_to_order, cost: product.auto_cost ? Number(product.cost_price) : null }] : [];
  });
  const made = tracked.filter(({ made_to_order }) => made_to_order);
  const stocked = tracked.filter(({ made_to_order }) => !made_to_order);
  const needed = sumByProduct(made);
  const whole = toWholeMaterials(order.company_id, sent);
  const allPlans = await lockMaterials(new Map([...needed, ...whole.map(({ key }) => [key, quantities.get(key)!] as const)]), t, whole);
  // bahan yang sudah dihapus dari Inventory tidak punya stok lagi, sama dengan produk yang dihapus
  const bonuses = new Map(whole.flatMap(({ key }) => (allPlans.get(key)!.materials.length > 0 ? [[key, allPlans.get(key)!] as const] : [])));
  const plans = new Map([...needed.keys()].map((id) => [id, allPlans.get(id)!]));

  const short = [
    ...mergeDemand(stocked).filter(({ stock, quantity }) => stock < quantity).map((item) => `${item.product_name} tinggal ${item.stock.toLocaleString('id-ID')} ${item.unit}`),
    ...mergeDemand(made).flatMap(({ product_id, product_name, quantity, unit }) => {
      const { max } = plans.get(product_id)!;
      return max < quantity ? [`bahan ${product_name} cukup untuk ${max.toLocaleString('id-ID')} ${unit}`] : [];
    }),
    ...sent.flatMap(({ id, product_name, unit }) => {
      const { max } = bonuses.get(id) ?? { max: Infinity };
      return max < quantities.get(id)! ? [`${product_name} tinggal ${max.toLocaleString('id-ID')} ${unit}`] : [];
    }),
  ];
  if (short.length > 0) throw new ConflictError(`Stok kurang: ${short.join(', ')}`);

  await adjustProductStocks(sumByProduct(stocked.map(({ product_id, quantity }) => ({ product_id, quantity: -quantity }))), email, t);
  const stocksBefore = readStocksBefore(stocked);
  const madeCosts = await toAutoCosts(plans, needed, t);
  return {
    stocks: new Map([
      ...tracked.map(({ id, product_id, made_to_order, cost }) => [id, { stock_before: stocksBefore.get(id) ?? null, made_to_order, unit_cost: madeCosts.get(product_id) ?? cost }] as const),
      ...[...bonuses].map(([id, { cost }]) => [id, { stock_before: null, made_to_order: false, unit_cost: toUnitCost(cost, quantities.get(id)!, 0) }] as const),
    ]),
    plans: [...plans.values()],
    bonuses,
  };
};

export const recordDeliveryMaterials = async (delivery_order_id: string, { plans, bonuses }: TakenStock, author: { owner_id: string; email: string }, t: Transaction): Promise<void> => {
  await recordMaterialUses(plans, { delivery_order_id, sales_order_item_id: null }, author, t);
  for (const [sales_order_item_id, plan] of bonuses) await recordMaterialUses([plan], { delivery_order_id, sales_order_item_id }, author, t);
};

/** Yang kembali ke gudang masuk stok lagi. Hanya produk yang dulu memang dipotong saat DO terbit */
export const restockReturned = async (order: OrderWithItems, delivery: DeliveryOrder, handovers: Handovers, email: string, t: Transaction): Promise<void> => {
  const productOf = new Map(order.items.map(({ id, product_id }) => [id, product_id]));
  const returned = delivery.items.flatMap(({ stock_before, sales_order_item_id }) => {
    const { returned_quantity } = handovers.get(sales_order_item_id)!;
    return stock_before !== null && returned_quantity > 0 ? [{ product_id: productOf.get(sales_order_item_id)!, quantity: returned_quantity }] : [];
  });
  if (returned.length > 0) await adjustProductStocks(sumByProduct(returned), email, t);
  const bonusIds = new Set(toWholeMaterials(order.company_id, order.items).map(({ key }) => key));
  for (const { sales_order_item_id, quantity } of delivery.items.filter((item) => bonusIds.has(item.sales_order_item_id))) {
    await returnWholeMaterials(delivery.id, sales_order_item_id, handovers.get(sales_order_item_id)!.returned_quantity / quantity, email, t);
  }
};

/** Bahan produk yang dibuat saat dipesan kembali hanya kalau barangnya belum dibuat */
export const returnDeliveryMaterials = async (delivery: DeliveryOrder, is_made: unknown, email: string, t: Transaction): Promise<void> => {
  const hasMade = delivery.items.some(({ made_to_order }) => made_to_order);
  if (hasMade && !parseIsMade(is_made)) await returnMaterials({ delivery_order_id: delivery.id, sales_order_item_id: null }, email, t);
};
