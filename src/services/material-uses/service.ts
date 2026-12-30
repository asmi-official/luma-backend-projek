import { QueryTypes, type Transaction } from 'sequelize';
import sequelize from '../../databases';
import { invalid } from '../../utils/app-error';
import { roundMoney, roundQuantity } from '../../utils/quantity';
import { planProducts, type MaterialTake, type ProductPlan } from '../inventory/materials';
import { syncProductCosts } from '../products/costing';
import { adjustRemaining, findBatchProductIds, findProductBatches, findWholeBatches, lockBatches, type WholeMaterial } from '../inventory/repository';
import MaterialUse from './model';

/** Dokumen yang memakai bahannya */
export type UseSource = { production_id: string } | { transaction_id: string } | { delivery_order_id: string; sales_order_item_id: string | null };

/**
 * Hitungan bahan untuk beberapa produk sekaligus. Stok masuknya dikunci lebih dulu lalu dibaca ulang, supaya dua
 * pemakaian yang berbarengan tidak memakai sisa bahan yang sama. `whole` = bahan yang dikirim apa adanya; jumlahnya ada di
 * `quantities` dengan `key`-nya.
 */
export const lockMaterials = async (quantities: Map<string, number>, t: Transaction, whole: WholeMaterial[] = []): Promise<Map<string, ProductPlan>> => {
  const wholeKeys = new Set(whole.map(({ key }) => key));
  const product_ids = [...quantities.keys()].filter((id) => !wholeKeys.has(id));
  const readBatches = async () => [...(await findProductBatches(product_ids, t)), ...(await findWholeBatches(whole, t))];
  const locked = new Set((await readBatches()).map(({ id }) => id));
  if (locked.size === 0) return planProducts([], quantities);
  await lockBatches([...locked], t);
  return planProducts((await readBatches()).filter(({ id }) => locked.has(id)), quantities);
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
  await syncProductCosts(await findBatchProductIds([...uses.keys()], t), t);
};

type WholeUse = Pick<MaterialUse, 'id' | 'inventory_id' | 'quantity'> & { conversion: number };

/** Barang gratis dari Inventory yang kembali dari satu DO, mungkin hanya sebagian. `share` = bagian yang kembali, 1 = semuanya */
export const returnWholeMaterials = async (delivery_order_id: string, sales_order_item_id: string, share: number, email: string, t: Transaction): Promise<void> => {
  const uses = await sequelize.query<WholeUse>(
    `SELECT m.id, m.inventory_id, m.quantity::float8 AS quantity, u.conversion::float8 AS conversion
     FROM material_uses m JOIN inventories i ON i.id = m.inventory_id JOIN flex_params u ON u.id = i.unit_id
     WHERE m.delivery_order_id = :delivery_order_id AND m.sales_order_item_id = :sales_order_item_id AND m.returned_at IS NULL
     ORDER BY i.created_at DESC, i.id DESC FOR UPDATE OF i`,
    { replacements: { delivery_order_id, sales_order_item_id }, type: QueryTypes.SELECT, transaction: t }
  );
  // yang terakhir diambil kembali lebih dulu, supaya barangnya tidak terpecah ke semua stok masuk
  let rest = uses.reduce((sum, { quantity, conversion }) => sum + quantity * conversion, 0) * share;
  const back = new Map<string, number>();
  for (const { id, inventory_id, quantity, conversion } of uses) {
    const returned = Math.min(quantity, roundQuantity(rest / conversion));
    if (returned <= 0) break;
    rest -= returned * conversion;
    back.set(inventory_id, returned);
    await MaterialUse.update(returned === quantity ? { returned_at: new Date() } : { quantity: roundQuantity(quantity - returned) }, { where: { id }, transaction: t });
  }
  if (back.size === 0) return;
  await adjustRemaining(back, email, t);
  await syncProductCosts(await findBatchProductIds([...back.keys()], t), t);
};

/** Batal dipakai, jadi bahannya kembali ke stok masuk asalnya */
export const returnMaterials = async (source: UseSource, email: string, t: Transaction): Promise<void> => {
  const uses = await MaterialUse.findAll({ where: { ...source, returned_at: null }, transaction: t });
  if (uses.length === 0) return;
  await lockBatches(uses.map(({ inventory_id }) => inventory_id), t);
  await adjustRemaining(new Map(uses.map(({ inventory_id, quantity }) => [inventory_id, quantity])), email, t);
  await MaterialUse.update({ returned_at: new Date() }, { where: { id: uses.map(({ id }) => id) }, transaction: t });
  await syncProductCosts(await findBatchProductIds(uses.map(({ inventory_id }) => inventory_id), t), t);
};

/** Biaya semua bahan satu produksi. Harganya dibaca ulang, karena bisa baru diisi selagi produksinya berjalan */
export const readUsedCost = async (production_id: string, t: Transaction): Promise<number | null> => {
  await sequelize.query(
    `UPDATE material_uses m SET unit_cost = i.unit_cost FROM inventories i
     WHERE i.id = m.inventory_id AND m.production_id = :production_id AND m.returned_at IS NULL`,
    { replacements: { production_id }, type: QueryTypes.UPDATE, transaction: t }
  );
  return sumUseCosts(await MaterialUse.findAll({ where: { production_id, returned_at: null }, transaction: t }));
};

/** null kalau ada yang belum punya harga */
export const sumUseCosts = (uses: Pick<MaterialUse, 'quantity' | 'unit_cost'>[]): number | null => {
  if (uses.length === 0 || uses.some(({ unit_cost }) => unit_cost === null)) return null;
  return roundMoney(uses.reduce((sum, { quantity, unit_cost }) => sum + quantity * unit_cost!, 0));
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
