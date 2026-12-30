import type { Transaction } from 'sequelize';
import { latestCost, planMaterials, risingMaterials, unpricedMaterials, type ProductPlan } from '../inventory/materials';
import { findProductBatches, type MaterialBatch } from '../inventory/repository';
import { roundMoney } from '../../utils/quantity';
import { readPrice, toUnitPrice } from '../../utils/pack';
import type Product from './model';
import { findExtraCosts, findUncostedProducts, findLastProductionCosts, lockAutoProducts, updateProductCosts } from './costing-repository';

type CostedProduct = Pick<Product, 'id' | 'cost_price' | 'extra_cost'>;

/** Harga modal per produk dari biaya bahannya. null = ada bahan yang belum punya harga */
export const toUnitCost = (material_cost: number | null, quantity: number, extra_cost: number | string): number | null =>
  material_cost === null || quantity <= 0 ? null : roundMoney(material_cost / quantity + Number(extra_cost));

/** Modal per produk dari bahan yang benar-benar diambil. Hanya produk yang modalnya otomatis dan harga bahannya lengkap */
export const toAutoCosts = async (plans: Map<string, ProductPlan>, quantities: Map<string, number>, t: Transaction): Promise<Map<string, number>> => {
  const extras = await findExtraCosts([...plans.keys()], t);
  return new Map(
    [...extras].flatMap(([id, extra_cost]) => {
      const { cost, materials } = plans.get(id)!;
      const unit_cost = materials.length === 0 ? null : toUnitCost(cost, quantities.get(id)!, extra_cost);
      return unit_cost === null ? [] : [[id, unit_cost] as const];
    })
  );
};

const estimate = (batches: MaterialBatch[], extra_cost: number | string): number | null =>
  batches.length === 0 ? null : toUnitCost(planMaterials(batches, 1).cost, 1, extra_cost);

/**
 * Harga modal sekarang untuk beberapa produk. Yang pernah diproduksi memakai modal hasil produksinya, selebihnya
 * perkiraan dari bahan yang akan dipakai berikutnya. Yang belum bisa dihitung tidak ada di hasilnya.
 */
const readCosts = async (products: CostedProduct[], t: Transaction): Promise<Map<string, number>> => {
  const ids = products.map(({ id }) => id);
  const batches = await findProductBatches(ids, t);
  const produced = await findLastProductionCosts(ids, t);
  return new Map(
    products.flatMap(({ id, extra_cost }) => {
      const cost = produced.get(id) ?? estimate(batches.filter(({ product_id }) => product_id === id), extra_cost);
      return cost === null ? [] : [[id, cost] as const];
    })
  );
};

/**
 * Dipanggil setiap kali harga, takaran, atau sisa bahan berubah. Produk yang sedang dikunci orang lain dilewati supaya
 * tidak saling menunggu: yang menguncinya menghitung ulang sendiri. Yang pernah diproduksi tidak ikut, karena modalnya
 * rata-rata stok yang sudah jadi.
 */
export const syncProductCosts = async (product_ids: string[], t: Transaction): Promise<void> => {
  const products = await lockAutoProducts(product_ids, t);
  if (products.length === 0) return;
  const produced = await findLastProductionCosts(products.map(({ id }) => id), t);
  const costs = await readCosts(products.filter(({ id }) => !produced.has(id)), t);
  const changed = products.filter(({ id, cost_price }) => costs.has(id) && costs.get(id) !== Number(cost_price));
  await updateProductCosts(new Map(changed.map(({ id }) => [id, costs.get(id)!])), t);
};

/** Mulai dihitung otomatis. Yang bahannya belum lengkap tetap memakai modal terakhirnya */
export const startAutoCost = async (products: CostedProduct[], t: Transaction): Promise<void> => updateProductCosts(await readCosts(products, t), t);

/** Mengisi `unpriced_materials` produk yang modalnya otomatis: bahan yang belum punya harga. null = belum punya bahan sama sekali */
export const withCostState = async (products: Product[], t: Transaction): Promise<Product[]> => {
  const auto = products.filter(({ auto_cost }) => auto_cost);
  const batches = await findProductBatches(auto.map(({ id }) => id), t);
  for (const product of auto) {
    const own = batches.filter(({ product_id }) => product_id === product.id);
    product.unpriced_materials = own.length === 0 ? null : unpricedMaterials(own);
  }
  return products;
};

/** Produk yang belum pernah dipilih cara hitung modalnya, dan bahan serta harganya sudah lengkap */
export const readCostSuggestions = async (company_id: string, t: Transaction) => {
  const products = await findUncostedProducts(company_id, t);
  const costs = await readCosts(products, t);
  return products.flatMap(({ id, name, unit, cost_price, sell_price, bulk_price, pack_size, pack_price }) =>
    costs.has(id) ? [{ id, name, unit, sell_price, bulk_price: bulk_price ?? (pack_price && pack_size ? readPrice(toUnitPrice(Number(pack_price), pack_size)) : null), cost_price: Number(cost_price), new_cost: costs.get(id)! }] : []
  );
};

/** Rincian biaya bahan satu produk, dan jadinya nanti saat semua bahannya sudah memakai belanja terakhir */
export const readCostDetail = async (batches: MaterialBatch[], product_id: string, t: Transaction) => {
  const { cost, materials } = planMaterials(batches, 1);
  return {
    material_cost: materials.length === 0 || cost === null ? null : roundMoney(cost),
    next_material_cost: materials.length === 0 ? null : latestCost(batches),
    rising_materials: risingMaterials(batches),
    is_produced: (await findLastProductionCosts([product_id], t)).has(product_id),
  };
};
