import type { Transaction } from 'sequelize';
import { countMakeable, findMissingMaterials } from '../inventory/materials';
import { findProductBatches } from '../inventory/repository';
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

/** Yang bisa dikirim sekarang per produk; yang sudah dihapus tidak ikut */
export const findAvailableStocks = async (ids: string[], t: Transaction): Promise<Map<string, number>> =>
  new Map((await withMakeable(await findProductStocks(ids, t), t)).map(({ id, stock }) => [id, stock]));
