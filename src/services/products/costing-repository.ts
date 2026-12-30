import { QueryTypes, type Transaction } from 'sequelize';
import sequelize from '../../databases';
import Product from './model';

/** NO KEY, supaya penjualan yang hanya menunjuk produknya tidak ikut menunggu */
export const lockAutoProducts = async (ids: string[], t: Transaction) => {
  if (ids.length === 0) return [];
  return Product.findAll({
    where: { id: [...new Set(ids)], auto_cost: true },
    attributes: ['id', 'cost_price', 'extra_cost'],
    order: [['id', 'ASC']],
    lock: t.LOCK.NO_KEY_UPDATE,
    skipLocked: true,
    transaction: t,
  });
};

export const findUncostedProducts = async (company_id: string, t: Transaction) =>
  Product.findAll({
    where: { company_id, auto_cost: null },
    attributes: ['id', 'name', 'unit', 'cost_price', 'extra_cost', 'sell_price', 'bulk_price', 'pack_size', 'pack_price'],
    order: [['name', 'ASC'], ['id', 'ASC']],
    transaction: t,
  });

/** Biaya lain per produk, hanya untuk yang modalnya otomatis */
export const findExtraCosts = async (ids: string[], t: Transaction): Promise<Map<string, number>> => {
  const products = await Product.findAll({ where: { id: ids, auto_cost: true }, attributes: ['id', 'extra_cost'], transaction: t });
  return new Map(products.map(({ id, extra_cost }) => [id, Number(extra_cost)]));
};

export const updateProductCosts = async (costs: Map<string, number>, t: Transaction): Promise<void> => {
  if (costs.size === 0) return;
  await sequelize.query(
    `UPDATE products p SET cost_price = c.cost FROM unnest(ARRAY[:ids]::uuid[], ARRAY[:costs]::numeric[]) AS c (id, cost) WHERE p.id = c.id`,
    { replacements: { ids: [...costs.keys()], costs: [...costs.values()] }, type: QueryTypes.UPDATE, transaction: t }
  );
};

/** Modal per hasil dari produksi terakhir tiap produk. Yang belum pernah diproduksi, atau sekarang dibuat saat dipesan, tidak ada di hasilnya */
export const findLastProductionCosts = async (product_ids: string[], t: Transaction): Promise<Map<string, number>> => {
  if (product_ids.length === 0) return new Map();
  const rows = await sequelize.query<{ product_id: string; unit_cost: string }>(
    `SELECT DISTINCT ON (d.product_id) d.product_id, d.unit_cost FROM productions d JOIN products p ON p.id = d.product_id
     WHERE d.product_id IN (:product_ids) AND d.status = 'done' AND d.unit_cost IS NOT NULL AND NOT p.made_to_order
     ORDER BY d.product_id, d.finished_at DESC`,
    { replacements: { product_ids }, type: QueryTypes.SELECT, transaction: t }
  );
  return new Map(rows.map(({ product_id, unit_cost }) => [product_id, Number(unit_cost)]));
};

export const enableAutoCost = async (ids: string[], updated_by: string, t: Transaction) =>
  Product.update({ auto_cost: true, updated_by }, { where: { id: ids }, transaction: t });
