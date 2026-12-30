import { Transaction, WhereOptions, OrderItem, Op, QueryTypes, fn, col } from "sequelize";
import sequelize from "../../databases";
import Product, { LOW_STOCK_LIMIT, ProductCreationAttributes } from "./model";

export const createProduct = async (
  data: ProductCreationAttributes,
  t?: Transaction,
) => {
  return Product.create(data, { transaction: t });
};

export const findAllProducts = async (
  where: WhereOptions,
  order: OrderItem[],
  page: number,
  limit: number,
  t?: Transaction,
) => {
  return Product.findAndCountAll({
    where,
    order: order.length ? order : [["created_at", "DESC"], ["id", "DESC"]],
    limit,
    offset: (page - 1) * limit,
    transaction: t,
  });
};

// hitung jumlah produk aktif & tidak aktif dalam 1 query (GROUP BY active).
// where yang dipakai sama dengan listing tapi tanpa kondisi `active`,
// supaya angka ringkasan tidak ikut terpotong saat user memfilter by active
export const countProductsByActive = async (
  where: WhereOptions,
  t?: Transaction
): Promise<{ total_active: number; total_inactive: number }> => {
  const rows = (await Product.findAll({
    where,
    attributes: ['active', [fn('COUNT', col('id')), 'total']],
    group: ['active'],
    raw: true,
    transaction: t,
  })) as unknown as { active: boolean; total: string }[];

  let total_active = 0;
  let total_inactive = 0;

  for (const row of rows) {
    if (row.active) total_active = Number(row.total);
    else total_inactive = Number(row.total);
  }

  return { total_active, total_inactive };
};

export const findProductById = async (id: string, t?: Transaction) => {
  return Product.findByPk(id, { transaction: t });
};

export const findProductByName = async (
  name: string,
  company_id: string | null,
  t?: Transaction,
  excludeId?: string,
) => {
  return Product.findOne({
    where: {
      name: { [Op.iLike]: name },
      company_id,
      ...(excludeId && { id: { [Op.ne]: excludeId } }),
    },
    transaction: t,
  });
};

export const updateProduct = async (
  id: string,
  data: Partial<ProductCreationAttributes>,
  t?: Transaction,
) => {
  return Product.update(data, { where: { id }, transaction: t });
};

// cari semua produk yang saat ini terikat ke 1 promo.
// dipakai saat sync: produk lama yang tidak ada di daftar baru promonya dikosongkan
export const findProductsByPromoId = async (
  promo_id: string,
  owner_id: string,
  t?: Transaction,
) => {
  return Product.findAll({
    where: { promo_id, owner_id },
    transaction: t,
  });
};

// cari produk yang sudah terikat promo LAIN (promo_id terisi & bukan promo ini).
// status promonya dicek terpisah di service, supaya file ini tidak perlu
// meng-import model Promo (menghindari circular import)
export const findProductsWithOtherPromo = async (
  product_ids: string[],
  owner_id: string,
  excludePromoId: string | null,
  t?: Transaction,
) => {
  if (product_ids.length === 0) return [];

  return Product.findAll({
    where: {
      id: product_ids,
      owner_id,
      promo_id: {
        [Op.ne]: null,
        ...(excludePromoId && { [Op.notIn]: [excludePromoId] }),
      },
    },
    transaction: t,
  });
};

// ambil produk berdasarkan kumpulan id, dibatasi owner (untuk validasi kepemilikan)
export const findProductsByIds = async (
  ids: string[],
  owner_id: string,
  t?: Transaction,
) => {
  if (ids.length === 0) return [];

  return Product.findAll({
    where: { id: ids, owner_id },
    transaction: t,
  });
};

/** Produk satu cabang, semuanya atau hanya id yang diminta */
export const findBranchProducts = async (company_id: string, ids: string[] | undefined, t: Transaction) => {
  return Product.findAll({
    where: { company_id, ...(ids && { id: ids }) },
    order: [['created_at', 'ASC'], ['id', 'ASC']],
    transaction: t,
  });
};

// tanpa harga jual berarti hanya dijual partai ke usaha lain, jadi tidak ada di Kasir dan stoknya tidak dipantau
const SOLD_DIRECTLY = { active: true, sell_price: { [Op.gt]: 0 } };

/** Produk yang dijual satu cabang, untuk menu pelanggan */
export const findMenuProducts = async (company_id: string, t: Transaction) => {
  return Product.findAll({
    where: { company_id, ...SOLD_DIRECTLY },
    attributes: ['id', 'name', 'category', 'description', 'photo_url', 'sell_price', 'stock', 'made_to_order', 'promo_id', 'promo_discount'],
    order: [['category', 'ASC'], ['name', 'ASC'], ['id', 'ASC']],
    transaction: t,
  });
};

/** Produk aktif yang dijual partai di beberapa cabang, semuanya atau hanya id yang diminta */
export const findBulkProducts = async (company_ids: string[], ids: string[] | undefined, t: Transaction) => {
  return Product.findAll({
    where: { company_id: company_ids, active: true, [Op.or]: [{ bulk_price: { [Op.gt]: 0 } }, { pack_price: { [Op.gt]: 0 } }], ...(ids && { id: ids }) },
    attributes: ['id', 'company_id', 'name', 'category', 'description', 'photo_url', 'unit', 'bulk_price', 'pack_unit', 'pack_size', 'pack_price', 'min_order', 'lead_time_days'],
    order: [['category', 'ASC'], ['name', 'ASC'], ['id', 'ASC']],
    transaction: t,
  });
};

/** Yang diperlukan untuk mengenali produk yang sudah ada di beberapa cabang */
export const findProductIdentities = async (company_ids: string[], t: Transaction) => {
  return Product.findAll({
    where: { company_id: company_ids },
    attributes: ['id', 'name', 'company_id', 'source_product_id', 'photo_id', 'photo_url', 'cost_price', 'auto_cost', 'sell_price', 'bulk_price', 'pack_unit', 'pack_size', 'pack_price', 'min_order', 'lead_time_days'],
    transaction: t,
  });
};

export const bulkCreateProducts = async (data: ProductCreationAttributes[], t: Transaction) => {
  return Product.bulkCreate(data, { transaction: t });
};

const COPIED_FIELDS = [
  'name', 'category', 'category_id', 'unit', 'description', 'photo_id', 'photo_url', 'min_order', 'lead_time_days', 'source_product_id', 'updated_by',
] as const;
const PRICE_FIELDS = ['cost_price', 'sell_price', 'bulk_price', 'pack_unit', 'pack_size', 'pack_price'] as const;

/** Nilainya beda-beda per produk, jadi memakai bulkCreate + updateOnDuplicate supaya cukup 1 query */
export const bulkUpdateCopiedProducts = async (
  items: (Pick<ProductCreationAttributes, (typeof COPIED_FIELDS | typeof PRICE_FIELDS)[number]> & { id: string })[],
  with_price: boolean,
  t: Transaction,
) => {
  if (items.length === 0) return [];
  return Product.bulkCreate(items as ProductCreationAttributes[], {
    updateOnDuplicate: with_price ? [...COPIED_FIELDS, ...PRICE_FIELDS] : [...COPIED_FIELDS],
    transaction: t,
  });
};

/** products.category menyimpan nama kategorinya, jadi disamakan setiap kali kategorinya berganti nama */
export const syncProductCategoryNames = async (category_ids: string[], t: Transaction): Promise<void> => {
  if (category_ids.length === 0) return;
  await sequelize.query(
    `UPDATE products p SET category = f.value_param
     FROM flex_params f
     WHERE f.id = p.category_id AND p.category_id IN (:category_ids) AND p.category IS DISTINCT FROM f.value_param`,
    { replacements: { category_ids }, transaction: t }
  );
};

// set promo ke banyak produk sekaligus, nilainya bisa beda-beda per produk
// (harga spesial tiap produk tidak sama).
// pakai bulkCreate + updateOnDuplicate supaya cukup 1 query, bukan N query update.
// promo_id / promo_discount null = melepas promo dari produk itu
export const bulkUpdateProductPromo = async (
  items: { id: string; promo_id: string | null; promo_discount: string | null }[],
  updated_by: string,
  t?: Transaction,
) => {
  if (items.length === 0) return [];

  return Product.bulkCreate(
    items.map((item) => ({
      id: item.id,
      promo_id: item.promo_id,
      promo_discount: item.promo_discount,
      updated_by,
    })) as unknown as ProductCreationAttributes[],
    {
      updateOnDuplicate: ['promo_id', 'promo_discount', 'updated_by'],
      transaction: t,
    },
  );
};

export const deleteProduct = async (
  id: string,
  deleted_by: string,
  t?: Transaction,
) => {
  await Product.update({ deleted_by }, { where: { id }, transaction: t });
  return Product.destroy({ where: { id }, transaction: t });
};

/** Produk aktif yang stoknya sendiri menipis di cabang yang diminta: jumlah semuanya, dan beberapa yang paling sedikit */
export const findLowStockProducts = async (company_id: string | string[], limit: number, t: Transaction) => {
  const { count, rows } = await Product.findAndCountAll({
    where: { company_id, ...SOLD_DIRECTLY, made_to_order: false, stock: { [Op.lte]: LOW_STOCK_LIMIT } },
    attributes: ['id', 'name', 'category', 'stock', 'unit'],
    order: [['stock', 'ASC'], ['name', 'ASC'], ['id', 'ASC']],
    limit,
    transaction: t,
  });
  return { count, items: rows };
};

/** Dikunci dengan urutan yang sama seperti di Kasir, supaya dua pengurangan stok yang berbarengan tidak saling menunggu */
export const lockProductStocks = async (ids: string[], t: Transaction) =>
  Product.findAll({ where: { id: ids }, attributes: ['id', 'stock', 'made_to_order', 'cost_price', 'auto_cost', 'extra_cost'], order: [['id', 'ASC']], lock: t.LOCK.UPDATE, transaction: t });

export const findProductStocks = async (ids: string[], t: Transaction) =>
  Product.findAll({ where: { id: [...new Set(ids)] }, attributes: ['id', 'stock', 'made_to_order'], transaction: t });

/** Menambah (positif) atau mengurangi (negatif) stok beberapa produk sekaligus */
export const adjustProductStocks = async (changes: Map<string, number>, updated_by: string, t: Transaction): Promise<void> => {
  if (changes.size === 0) return;
  await sequelize.query(
    `UPDATE products p SET stock = p.stock + c.quantity, updated_by = :updated_by, updated_at = now()
     FROM unnest(ARRAY[:ids]::uuid[], ARRAY[:quantities]::int[]) AS c (id, quantity) WHERE p.id = c.id`,
    { replacements: { ids: [...changes.keys()], quantities: [...changes.values()], updated_by }, type: QueryTypes.UPDATE, transaction: t }
  );
};
