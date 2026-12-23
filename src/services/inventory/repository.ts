import { Transaction, WhereOptions, OrderItem, fn, col } from 'sequelize';
import Inventory, { InventoryCreationAttributes } from './model';
import Product from '../products/model';
import Company from '../company/model';
import Ingredient from '../ingredients/model';
import FlexParam from '../flex-params/model';

// kolom produk & cabang yang ikut di response — secukupnya untuk ditampilkan di list
const includeRelations = [
  {
    model: Product,
    as: 'product',
    attributes: ['id', 'sku', 'name', 'unit', 'stock'],
    required: false,
  },
  {
    model: Ingredient,
    as: 'ingredient',
    attributes: ['id', 'name', 'stock', 'unit_id'],
    required: false,
    include: [{ model: FlexParam, as: 'unit', attributes: ['id', 'value_param'], required: false }],
  },
  {
    model: Company,
    as: 'company',
    attributes: ['id', 'company_name', 'company_code', 'company_cabang'],
    required: false,
  },
];

export const createInventory = async (
  data: InventoryCreationAttributes,
  t?: Transaction
) => {
  return Inventory.create(data, { transaction: t });
};

export const bulkCreateInventories = async (data: InventoryCreationAttributes[], t?: Transaction) => {
  return Inventory.bulkCreate(data, { transaction: t });
};

// tanpa include: FOR UPDATE tidak bisa dipakai di sisi nullable dari LEFT JOIN
export const lockInventory = async (id: string, t: Transaction) => {
  return Inventory.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE });
};

export const findAllInventories = async (
  where: WhereOptions,
  order: OrderItem[],
  page: number,
  limit: number,
  t?: Transaction
) => {
  return Inventory.findAndCountAll({
    where,
    include: includeRelations,
    order: order.length ? order : [['created_at', 'DESC']],
    limit,
    offset: (page - 1) * limit,
    distinct: true,
    transaction: t,
  });
};

export const findInventoryById = async (id: string, t?: Transaction) => {
  return Inventory.findByPk(id, {
    include: includeRelations,
    transaction: t,
  });
};

// ringkasan untuk kartu di halaman Inventory:
// - jumlah dokumen per status (Draft / Selesai), dihitung GROUP BY dalam 1 query
// - jumlah produk berbeda yang punya catatan inventory (COUNT DISTINCT product_id)
export const countInventorySummary = async (
  where: WhereOptions,
  t?: Transaction
): Promise<{
  count_document_draft: number;
  count_document_selesai: number;
  count_product: number;
}> => {
  // include dipasang (tanpa attributes) supaya where boleh menyebut kolom
  // tabel join seperti $product.name$ saat user memakai search
  const summaryInclude = [
    { model: Product, as: 'product', attributes: [], required: false },
    { model: Ingredient, as: 'ingredient', attributes: [], required: false },
    { model: Company, as: 'company', attributes: [], required: false },
  ];

  const statusRows = (await Inventory.findAll({
    where,
    include: summaryInclude,
    attributes: ['status_document', [fn('COUNT', col('Inventory.id')), 'total']],
    group: ['Inventory.status_document'],
    raw: true,
    transaction: t,
  })) as unknown as { status_document: string; total: string }[];

  const productRows = (await Inventory.findAll({
    where,
    include: summaryInclude,
    attributes: [[fn('COUNT', fn('DISTINCT', col('Inventory.product_id'))), 'total']],
    raw: true,
    transaction: t,
  })) as unknown as { total: string }[];

  let count_document_draft = 0;
  let count_document_selesai = 0;

  for (const row of statusRows) {
    const total = Number(row.total);
    if (row.status_document === 'Draft') count_document_draft = total;
    else if (row.status_document === 'Selesai') count_document_selesai = total;
  }

  return {
    count_document_draft,
    count_document_selesai,
    count_product: Number(productRows[0]?.total ?? 0),
  };
};

export const updateInventory = async (
  id: string,
  data: Partial<InventoryCreationAttributes>,
  t?: Transaction
) => {
  return Inventory.update(data, { where: { id }, transaction: t });
};

// soft delete: deleted_by diisi dulu karena destroy() hanya mengisi deleted_at
export const deleteInventory = async (
  id: string,
  deleted_by: string,
  t?: Transaction
) => {
  await Inventory.update({ deleted_by }, { where: { id }, transaction: t });
  return Inventory.destroy({ where: { id }, transaction: t });
};
