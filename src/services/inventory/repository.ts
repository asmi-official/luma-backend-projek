import { Transaction, WhereOptions, OrderItem, literal } from 'sequelize';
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

const batchAttributes = {
  include: [[queuePosition, 'queue_position']] as [typeof queuePosition, string][],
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

export const findBatchProductIds = async (inventory_id: string, t: Transaction): Promise<string[]> => {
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
