import type { Transaction } from 'sequelize';
import { lockMaterials, recordMaterialUses, returnMaterials } from '../material-uses/service';
import { toAutoCosts } from '../products/costing';
import type { SoldProduct } from '../notifications/events';
import type SalesTransaction from './model';
import { findMadeItems, reduceProductStock, returnProductStock, updateItemCosts } from './repository';

export type ReducedProduct = SoldProduct & { is_short: boolean };

/** Yang dibuat saat dipesan memotong bahannya. Kalau bahannya kurang, yang ada tetap dipotong dan `is_short`-nya true */
const useMaterials = async ({ id, owner_id }: SalesTransaction, email: string, t: Transaction): Promise<ReducedProduct[]> => {
  const items = await findMadeItems(id, t);
  if (items.length === 0) return [];
  const quantities = new Map(items.map(({ product_id, quantity }) => [product_id, quantity]));
  const plans = await lockMaterials(quantities, t);
  await updateItemCosts(id, await toAutoCosts(plans, quantities, t), t);
  await recordMaterialUses(plans.values(), { transaction_id: id }, { owner_id, email }, t);
  return items.map(({ product_id, product_name, quantity }) => {
    const { max } = plans.get(product_id)!;
    return { product_id, product_name, made_to_order: true, stock_before: max, stock_after: Math.max(0, max - quantity), is_short: max < quantity };
  });
};

/** Semua yang terjual keluar: stok produknya, atau bahannya kalau dibuat saat dipesan */
export const takeSaleStock = async (transaction: SalesTransaction, email: string, t: Transaction): Promise<ReducedProduct[]> => [
  ...(await reduceProductStock(transaction.id, email, t)),
  ...(await useMaterials(transaction, email, t)),
];

/** Transaksi batal: stok produknya kembali kalau barangnya masih bisa dijual, dan bahannya kalau pesanannya belum dibuat */
export const returnSaleStock = async (
  transaction_id: string,
  { is_made, is_sellable }: { is_made: boolean; is_sellable: boolean },
  email: string,
  t: Transaction
): Promise<void> => {
  if (is_sellable) await returnProductStock(transaction_id, email, t);
  if (!is_made) await returnMaterials({ transaction_id }, email, t);
};
