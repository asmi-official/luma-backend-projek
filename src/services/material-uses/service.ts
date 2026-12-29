import { QueryTypes, type Transaction } from 'sequelize';
import sequelize from '../../databases';
import { invalid } from '../../utils/app-error';
import { roundQuantity } from '../../utils/quantity';
import { planProducts, type MaterialTake, type ProductPlan } from '../inventory/materials';
import { adjustRemaining, findProductBatches, lockBatches } from '../inventory/repository';
import MaterialUse from './model';

/** Dokumen yang memakai bahannya */
export type UseSource = { production_id: string } | { transaction_id: string } | { delivery_order_id: string };

/**
 * Hitungan bahan untuk beberapa produk sekaligus. Stok masuknya dikunci lebih dulu lalu dibaca ulang, supaya dua
 * pemakaian yang berbarengan tidak memakai sisa bahan yang sama.
 */
export const lockMaterials = async (quantities: Map<string, number>, t: Transaction): Promise<Map<string, ProductPlan>> => {
  const product_ids = [...quantities.keys()];
  const locked = new Set((await findProductBatches(product_ids, t)).map(({ id }) => id));
  if (locked.size === 0) return planProducts([], quantities);
  await lockBatches([...locked], t);
  return planProducts((await findProductBatches(product_ids, t)).filter(({ id }) => locked.has(id)), quantities);
};

/** Memotong bahan sesuai hitungannya dan mencatat dari stok masuk mana saja */
export const recordMaterialUses = async (
  plans: Iterable<ProductPlan>,
  source: UseSource,
  { owner_id, email }: { owner_id: string; email: string },
  t: Transaction
): Promise<void> => {
  const uses = new Map<string, MaterialTake>();
  for (const use of [...plans].flatMap(({ materials }) => materials.flatMap((material) => material.uses))) {
    uses.set(use.inventory_id, { ...use, quantity: roundQuantity((uses.get(use.inventory_id)?.quantity ?? 0) + use.quantity) });
  }
  if (uses.size === 0) return;
  await adjustRemaining(new Map([...uses.values()].map((use) => [use.inventory_id, -use.quantity])), email, t);
  await MaterialUse.bulkCreate([...uses.values()].map((use) => ({ ...use, ...source, owner_id })), { transaction: t });
};

/** Batal dipakai, jadi bahannya kembali ke stok masuk asalnya */
export const returnMaterials = async (source: UseSource, email: string, t: Transaction): Promise<void> => {
  const uses = await MaterialUse.findAll({ where: { ...source, returned_at: null }, transaction: t });
  if (uses.length === 0) return;
  await lockBatches(uses.map(({ inventory_id }) => inventory_id), t);
  await adjustRemaining(new Map(uses.map(({ inventory_id, quantity }) => [inventory_id, quantity])), email, t);
  await MaterialUse.update({ returned_at: new Date() }, { where: { id: uses.map(({ id }) => id) }, transaction: t });
};

export type UsedMaterial = { name: string; unit: string; quantity: number; remaining: number };

/** Bahan yang terpakai satu transaksi, dijumlahkan per bahan dalam satuan belanja terbarunya, dan sisanya sekarang di Inventory */
export const findUsedMaterials = async (transaction_id: string, company_id: string, t: Transaction): Promise<UsedMaterial[]> =>
  sequelize.query<UsedMaterial>(
    `WITH used AS (
       SELECT lower(m.name) AS key, SUM(m.quantity * u.conversion) AS base
       FROM material_uses m JOIN inventories i ON i.id = m.inventory_id JOIN flex_params u ON u.id = i.unit_id
       WHERE m.transaction_id = :transaction_id AND m.returned_at IS NULL GROUP BY 1
     )
     SELECT latest.name, latest.unit, round(used.base / latest.conversion, 6)::float8 AS quantity,
       round(COALESCE(stock.base, 0) / latest.conversion, 6)::float8 AS remaining
     FROM used
     JOIN LATERAL (
       SELECT i.name, u.value_param AS unit, u.conversion FROM inventories i JOIN flex_params u ON u.id = i.unit_id
       WHERE i.company_id = :company_id AND lower(i.name) = used.key ORDER BY i.deleted_at IS NULL DESC, i.created_at DESC LIMIT 1
     ) latest ON true
     LEFT JOIN LATERAL (
       SELECT SUM(i.remaining_stock * u.conversion) AS base FROM inventories i JOIN flex_params u ON u.id = i.unit_id
       WHERE i.company_id = :company_id AND lower(i.name) = used.key AND i.deleted_at IS NULL
     ) stock ON true
     ORDER BY latest.name`,
    { replacements: { transaction_id, company_id }, type: QueryTypes.SELECT, transaction: t }
  );

/** Hanya orangnya yang tahu apakah pesanan yang dibatalkan sudah telanjur dibuat, jadi wajib dijawab */
export const parseIsMade = (value: unknown): boolean => {
  if (typeof value !== 'boolean') throw invalid('is_made', 'Pilih dulu pesanannya sudah dibuat atau belum');
  return value;
};
