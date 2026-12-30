import type { Transaction } from 'sequelize';
import { countMakeable, findMissingMaterials, planMaterials } from '../inventory/materials';
import { findProductBatches } from '../inventory/repository';
import { readCostDetail } from './costing';
import { roundMoney } from '../../utils/quantity';
import type Product from './model';
import { findProductStocks } from './repository';

/**
 * Produk yang dibuat saat dipesan tidak punya stok sendiri: `stock`-nya menjadi jumlah yang bisa dibuat dari bahannya,
 * dan `missing_materials` menyebut bahan yang habis supaya kasir tahu alasannya.
 */
export const withMakeable = async (products: Product[], t: Transaction): Promise<Product[]> => {
  const made = products.filter(({ made_to_order }) => made_to_order);
  const batches = await findProductBatches(made.map(({ id }) => id), t);
  for (const product of made) {
    const own = batches.filter(({ product_id }) => product_id === product.id);
    product.stock = countMakeable(own);
    product.missing_materials = findMissingMaterials(own);
  }
  return products;
};

export type AvailableStock = { stock: number | null; made_to_order: boolean };

/** Produk yang sudah dihapus tidak punya stok lagi */
const NO_STOCK: AvailableStock = { stock: null, made_to_order: false };

/** Yang bisa dikirim sekarang per produk */
export const readAvailableStocks = async (ids: string[], t: Transaction): Promise<(id: string) => AvailableStock> => {
  const products = await withMakeable(await findProductStocks(ids, t), t);
  const stocks = new Map(products.map(({ id, stock, made_to_order }) => [id, { stock, made_to_order }]));
  return (id) => stocks.get(id) ?? NO_STOCK;
};

/** Bahan untuk satu produk dengan sisa dan biayanya, dan berapa yang bisa dibuat sekarang */
export const readRecipe = async (product_id: string, t: Transaction) => {
  const batches = await findProductBatches([product_id], t);
  const { max, materials } = planMaterials(batches, 1);
  return {
    max,
    ...(await readCostDetail(batches, product_id, t)),
    materials: materials.map(({ name, unit, needed, stock, cost }) => ({ name, unit, needed, stock, cost: cost === null ? null : roundMoney(cost) })),
  };
};
