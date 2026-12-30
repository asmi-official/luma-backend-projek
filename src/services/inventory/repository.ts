import { Transaction, WhereOptions, OrderItem, QueryTypes, literal } from 'sequelize';
import sequelize from '../../databases';
import Inventory, { InventoryCreationAttributes } from './model';
import InventoryItem, { InventoryItemCreationAttributes } from '../inventory-items/model';
import Product from '../products/model';
import Company from '../company/model';
import FlexParam from '../flex-params/model';

// dibuat baru tiap dipakai: sequelize menulis ke objek include, jadi satu objek
// tidak boleh dipasang di dua tempat
const unitInclude = () => ({
  model: FlexParam,
  as: 'unit',
  attributes: ['id', 'value_param', 'description', 'header_id', 'conversion'],
  required: false,
});

const batchInclude = () => [
  unitInclude(),
  {
    model: Company,
    as: 'company',
    attributes: ['id', 'company_name', 'company_code', 'company_cabang'],
    required: false,
  },
  // separate: diambil lewat query terpisah supaya limit pagination tetap per stok masuk
  {
    model: InventoryItem,
    as: 'items',
    attributes: ['id', 'inventory_id', 'product_id', 'quantity', 'unit_id'],
    separate: true,
    order: [[{ model: Product, as: 'product' }, 'name', 'ASC'], ['id', 'ASC']] as OrderItem[],
    include: [
      // required: produk yang sudah dihapus tidak ikut
      { model: Product, as: 'product', attributes: ['id', 'sku', 'name', 'unit'], required: true },
      unitInclude(),
    ],
  },
];

// urutan pemakaian barang bernama sama di cabang yang sama: yang masuk duluan dipakai duluan.
// 1 = sedang dipakai, 2 dst = menunggu, null = sudah habis
const queuePosition = literal(`(
  CASE WHEN "Inventory"."remaining_stock" > 0 THEN (
    SELECT COUNT(*)::int + 1 FROM inventories older
    WHERE older.owner_id = "Inventory"."owner_id"
      AND older.company_id = "Inventory"."company_id"
      AND lower(older.name) = lower("Inventory"."name")
      AND older.deleted_at IS NULL
      AND older.remaining_stock > 0
      AND (older.created_at, older.id) < ("Inventory"."created_at", "Inventory"."id")
  ) END
)`);

// terisi kalau stok masuknya dari barang PO yang datang; jumlah dan namanya terkunci
const sourceOrder = literal(`(
  SELECT o.po_no FROM purchase_receipt_items ri
  JOIN purchase_receipts r ON r.id = ri.purchase_receipt_id JOIN purchase_orders o ON o.id = r.purchase_order_id
  WHERE ri.inventory_id = "Inventory"."id" LIMIT 1
)`);

const batchAttributes = {
  include: [[queuePosition, 'queue_position'], [sourceOrder, 'po_no']] as [typeof queuePosition, string][],
};

export const createBatch = async (data: InventoryCreationAttributes, t: Transaction) => {
  return Inventory.create(data, { transaction: t });
};

export const findAllBatches = async (
  where: WhereOptions,
  order: OrderItem[],
  page: number,
  limit: number,
  t: Transaction
) => {
  return Inventory.findAndCountAll({
    where,
    attributes: batchAttributes,
    include: batchInclude(),
    order: order.length ? order : [['name', 'ASC'], ['created_at', 'ASC'], ['id', 'ASC']],
    limit,
    offset: (page - 1) * limit,
    distinct: true,
    transaction: t,
  });
};

export const findBatch = async (where: WhereOptions, t: Transaction) => {
  return Inventory.findOne({ where, attributes: batchAttributes, include: batchInclude(), transaction: t });
};

export const findBatchProductIds = async (inventory_id: string | string[], t: Transaction): Promise<string[]> => {
  const items = await InventoryItem.findAll({ where: { inventory_id }, attributes: ['product_id'], transaction: t });
  return items.map((item) => item.product_id);
};

// daftar yang dikirim jadi acuan penuh: produk yang masih ada diperbarui, yang baru ditambah,
// yang tidak disebut dihapus (soft delete) supaya tetap tercatat siapa yang membuat dan menghapusnya
export const syncBatchItems = async (
  inventory_id: string,
  rows: InventoryItemCreationAttributes[],
  email: string,
  t: Transaction
) => {
  const existing = await InventoryItem.findAll({ where: { inventory_id }, transaction: t });
  const rowsByProduct = new Map(rows.map((row) => [row.product_id, row]));

  const removedIds = existing.filter((item) => !rowsByProduct.has(item.product_id)).map((item) => item.id);
  if (removedIds.length > 0) {
    // deleted_by diisi dulu karena destroy() hanya mengisi deleted_at
    await InventoryItem.update({ deleted_by: email }, { where: { id: removedIds }, transaction: t });
    await InventoryItem.destroy({ where: { id: removedIds }, transaction: t });
  }

  for (const item of existing) {
    const row = rowsByProduct.get(item.product_id);
    if (!row) continue;
    rowsByProduct.delete(item.product_id);
    if (item.quantity !== row.quantity || item.unit_id !== row.unit_id) {
      await item.update({ quantity: row.quantity, unit_id: row.unit_id, updated_by: email }, { transaction: t });
    }
  }

  if (rowsByProduct.size > 0) await InventoryItem.bulkCreate([...rowsByProduct.values()], { transaction: t });
};

export const updateInventory = async (
  id: string,
  data: Partial<InventoryCreationAttributes>,
  t: Transaction
) => {
  return Inventory.update(data, { where: { id }, transaction: t });
};

// soft delete: deleted_by diisi dulu karena destroy() hanya mengisi deleted_at
export const deleteInventory = async (id: string, deleted_by: string, t: Transaction) => {
  await Inventory.update({ deleted_by }, { where: { id }, transaction: t });
  return Inventory.destroy({ where: { id }, transaction: t });
};

/** Beberapa stok masuk sekaligus, beserta produk yang memakainya */
export const bulkCreateBatches = async (rows: InventoryCreationAttributes[], items: InventoryItemCreationAttributes[], t: Transaction) => {
  await Inventory.bulkCreate(rows, { transaction: t });
  await InventoryItem.bulkCreate(items, { transaction: t });
};

/** Yang terbaru dulu, dan dikunci supaya sisanya tidak berubah sebelum disesuaikan. Yang sudah dihapus tidak ikut */
export const lockBatches = async (ids: string[], t: Transaction) =>
  Inventory.findAll({ where: { id: ids }, order: [['created_at', 'DESC'], ['id', 'DESC']], transaction: t, lock: t.LOCK.UPDATE });

/** Bahan dipakai (negatif) atau batal dipakai (positif): hanya sisanya yang berubah */
export const adjustRemaining = async (changes: Map<string, number>, updated_by: string, t: Transaction): Promise<void> => {
  await sequelize.query(
    `UPDATE inventories i SET remaining_stock = i.remaining_stock + c.quantity, updated_by = :updated_by, updated_at = now()
     FROM unnest(ARRAY[:ids]::uuid[], ARRAY[:quantities]::numeric[]) AS c (id, quantity) WHERE i.id = c.id`,
    { replacements: { ids: [...changes.keys()], quantities: [...changes.values()], updated_by }, type: QueryTypes.UPDATE, transaction: t }
  );
};

/** `per_product` sudah dalam satuan stok masuknya; `conversion` = isi 1 satuan itu dalam satuan dasarnya */
export type MaterialBatch = { id: string; product_id: string; name: string; unit: string; conversion: number; per_product: number; remaining: number; unit_cost: number | null };

/** Semua stok masuk yang dipakai beberapa produk, yang terlama dulu. Yang sudah habis ikut, supaya bahannya tetap terbaca kurang */
export const findProductBatches = async (product_ids: string[], t: Transaction): Promise<MaterialBatch[]> => {
  if (product_ids.length === 0) return [];
  return sequelize.query<MaterialBatch>(
    `SELECT i.id, ii.product_id, i.name, u.value_param AS unit, u.conversion::float8 AS conversion, i.remaining_stock::float8 AS remaining,
       (ii.quantity * iu.conversion / u.conversion)::float8 AS per_product, i.unit_cost::float8 AS unit_cost
     FROM inventory_items ii
     JOIN products p ON p.id = ii.product_id
     JOIN inventories i ON i.id = ii.inventory_id AND i.deleted_at IS NULL AND i.company_id = p.company_id
     JOIN flex_params u ON u.id = i.unit_id
     JOIN flex_params iu ON iu.id = ii.unit_id
     WHERE ii.product_id IN (:product_ids) AND ii.deleted_at IS NULL
     ORDER BY i.created_at, i.id`,
    { replacements: { product_ids }, type: QueryTypes.SELECT, transaction: t }
  );
};

/** Jumlah masuk dan sisanya sama-sama berubah; kalau hanya sisanya, selisihnya terbaca sebagai terpakai */
export const adjustBatches = async (changes: Map<string, number>, updated_by: string, t: Transaction): Promise<void> => {
  await sequelize.query(
    `UPDATE inventories i SET stock = i.stock + c.quantity, remaining_stock = i.remaining_stock + c.quantity, updated_by = :updated_by, updated_at = now()
     FROM unnest(ARRAY[:ids]::uuid[], ARRAY[:quantities]::numeric[]) AS c (id, quantity) WHERE i.id = c.id`,
    { replacements: { ids: [...changes.keys()], quantities: [...changes.values()], updated_by }, type: QueryTypes.UPDATE, transaction: t }
  );
};

const toPattern = (search = ''): string => `%${search.replace(/[\\%_]/g, '\\$&')}%`;

export type KnownMaterial = {
  name: string;
  unit_id: string;
  unit: string;
  products: { product_id: string; quantity: number; unit_id: string }[];
  /** Harga per satuan stoknya di PO terakhir */
  last_price: number | null;
  /** Satuan besar yang terakhir dipakai membelinya */
  pack_unit: string | null;
  pack_size: number | null;
};

/**
 * Bahan yang pernah masuk Inventory atau pernah dipesan lewat PO di satu cabang. Nama yang sama (tanpa membedakan huruf
 * besar) adalah bahan yang sama; satuan dan takarannya dari yang terakhir. `names` membatasi ke nama tertentu.
 */
export const findKnownMaterials = async (
  company_id: string,
  { names, search, limit }: { names?: string[]; search?: string; limit: number },
  t: Transaction
): Promise<KnownMaterial[]> => {
  const rows = await sequelize.query<Omit<KnownMaterial, 'last_price' | 'pack_size'> & { last_price: string | null; pack_size: string | null }>(
    `WITH known AS (
       SELECT name, unit_id, created_at, id AS inventory_id, NULL::jsonb AS products
       FROM inventories WHERE company_id = :company_id AND deleted_at IS NULL
       UNION ALL
       SELECT i.name, i.unit_id, o.created_at, NULL, i.products
       FROM purchase_order_items i JOIN purchase_orders o ON o.id = i.purchase_order_id
       WHERE o.company_id = :company_id AND o.status <> 'cancelled'
     ), latest AS (
       SELECT DISTINCT ON (lower(name)) * FROM known
       WHERE ${names ? 'lower(name) IN (:names)' : 'name ILIKE :pattern'}
       ORDER BY lower(name), created_at DESC
     )
     SELECT l.name, l.unit_id, u.value_param AS unit,
       COALESCE(l.products, (
         SELECT jsonb_agg(jsonb_build_object('product_id', ii.product_id, 'quantity', ii.quantity, 'unit_id', ii.unit_id))
         FROM inventory_items ii WHERE ii.inventory_id = l.inventory_id AND ii.deleted_at IS NULL
       ), '[]') AS products,
       (SELECT i.price FROM purchase_order_items i JOIN purchase_orders o ON o.id = i.purchase_order_id
        WHERE o.company_id = :company_id AND o.status <> 'cancelled' AND NOT i.is_bonus AND lower(i.name) = lower(l.name)
        ORDER BY o.created_at DESC LIMIT 1) AS last_price,
       pack.pack_unit, pack.pack_size
     FROM latest l JOIN flex_params u ON u.id = l.unit_id
     LEFT JOIN LATERAL (
       SELECT i.pack_unit, i.pack_size FROM purchase_order_items i JOIN purchase_orders o ON o.id = i.purchase_order_id
       WHERE o.company_id = :company_id AND o.status <> 'cancelled' AND i.pack_unit IS NOT NULL AND lower(i.name) = lower(l.name)
       ORDER BY o.created_at DESC LIMIT 1
     ) pack ON true
     ORDER BY lower(l.name) LIMIT :limit`,
    {
      replacements: { company_id, names: names ?? [], pattern: toPattern(search), limit },
      type: QueryTypes.SELECT,
      transaction: t,
    }
  );
  const toNumber = (value: string | null) => (value === null ? null : Number(value));
  return rows.map((row) => ({ ...row, last_price: toNumber(row.last_price), pack_size: toNumber(row.pack_size) }));
};

export type StockedMaterial = { name: string; unit: string; stock: number };

/** Bahan yang stok masuknya masih ada, yang sudah habis ikut. Sisanya dijumlahkan dalam satuan belanja terbarunya */
export const findStockedMaterials = async (
  company_id: string,
  { names, search, limit }: { names?: string[]; search?: string; limit: number },
  t: Transaction
): Promise<StockedMaterial[]> =>
  sequelize.query<StockedMaterial>(
    `SELECT latest.name, latest.unit, round(s.base / latest.conversion, 6)::float8 AS stock
     FROM (
       SELECT lower(i.name) AS key, SUM(i.remaining_stock * u.conversion) AS base
       FROM inventories i JOIN flex_params u ON u.id = i.unit_id
       WHERE i.company_id = :company_id AND i.deleted_at IS NULL AND ${names ? 'lower(i.name) IN (:names)' : 'i.name ILIKE :pattern'}
       GROUP BY 1 ORDER BY 1 LIMIT :limit
     ) s
     JOIN LATERAL (
       SELECT i.name, u.value_param AS unit, u.conversion FROM inventories i JOIN flex_params u ON u.id = i.unit_id
       WHERE i.company_id = :company_id AND lower(i.name) = s.key AND i.deleted_at IS NULL ORDER BY i.created_at DESC, i.id DESC LIMIT 1
     ) latest ON true
     ORDER BY s.key`,
    { replacements: { company_id, names: names ?? [], pattern: toPattern(search), limit }, type: QueryTypes.SELECT, transaction: t }
  );

/** Bahan mana saja yang masih tercatat di beberapa cabang sekaligus, `name` dalam huruf kecil */
export const findMaterialNames = (company_ids: string[], names: string[], t: Transaction): Promise<{ company_id: string; name: string }[]> =>
  sequelize.query<{ company_id: string; name: string }>(
    `SELECT DISTINCT company_id, lower(name) AS name FROM inventories WHERE company_id IN (:company_ids) AND lower(name) IN (:names) AND deleted_at IS NULL`,
    { replacements: { company_ids, names }, type: QueryTypes.SELECT, transaction: t }
  );

/** Bahan yang dikirim apa adanya. `key` = penanda pemanggilnya, dibalas sebagai product_id supaya hitungannya sama dengan bahan produk */
export type WholeMaterial = { key: string; company_id: string; name: string; unit: string };

/** Stok masuk bahan yang dikirim apa adanya, yang terlama dulu. per_product = isi 1 satuan yang dijanjikan dalam satuan stok masuknya */
export const findWholeBatches = async (materials: WholeMaterial[], t: Transaction): Promise<MaterialBatch[]> => {
  if (materials.length === 0) return [];
  return sequelize.query<MaterialBatch>(
    `SELECT i.id, w.key AS product_id, i.name, u.value_param AS unit, u.conversion::float8 AS conversion, i.remaining_stock::float8 AS remaining,
       (wu.conversion / u.conversion)::float8 AS per_product, i.unit_cost::float8 AS unit_cost
     FROM unnest(ARRAY[:keys]::text[], ARRAY[:companies]::uuid[], ARRAY[:names]::text[], ARRAY[:units]::text[]) AS w (key, company_id, name, unit)
     JOIN LATERAL (
       SELECT f.conversion FROM inventories x JOIN flex_params f ON f.id = x.unit_id
       WHERE x.company_id = w.company_id AND lower(x.name) = lower(w.name) AND f.value_param = w.unit ORDER BY x.created_at DESC LIMIT 1
     ) wu ON true
     JOIN inventories i ON i.company_id = w.company_id AND lower(i.name) = lower(w.name) AND i.deleted_at IS NULL
     JOIN flex_params u ON u.id = i.unit_id
     ORDER BY i.created_at, i.id`,
    {
      replacements: { keys: materials.map(({ key }) => key), companies: materials.map((row) => row.company_id), names: materials.map(({ name }) => name), units: materials.map(({ unit }) => unit) },
      type: QueryTypes.SELECT,
      transaction: t,
    }
  );
};
