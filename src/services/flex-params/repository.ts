import { Transaction, WhereOptions, OrderItem, Op, col, fn, where } from 'sequelize';
import FlexParam, { FlexParamCreationAttributes } from './model';

export const createFlexParam = async (data: FlexParamCreationAttributes, t?: Transaction) => {
  return FlexParam.create(data, { transaction: t });
};

export const findAllFlexParams = async (
  where: WhereOptions,
  order: OrderItem[],
  page: number,
  limit: number,
  t?: Transaction
) => {
  return FlexParam.findAndCountAll({
    where,
    order: order.length ? order : [['created_at', 'DESC'], ['id', 'DESC']],
    limit,
    offset: (page - 1) * limit,
    transaction: t,
  });
};

export const findFlexParamById = async (id: string, t?: Transaction) => {
  return FlexParam.findByPk(id, { transaction: t });
};

export const findVisibleFlexParam = async (id: string, visible: WhereOptions, t?: Transaction) => {
  return FlexParam.findOne({ where: { [Op.and]: [{ id }, visible] }, transaction: t });
};

export const findFlexParamsByIds = async (ids: string[], t?: Transaction) => {
  return FlexParam.findAll({ where: { id: ids }, transaction: t });
};

/** Pilihan pertama sebuah master bersama, menurut urutan dibuatnya */
export const findFirstSharedFlexParam = async (type_param: string, t?: Transaction) => {
  return FlexParam.findOne({ where: { type_param, owner_id: null }, order: [['created_at', 'ASC']], transaction: t });
};

/** Id semua baris dengan nama itu, milik siapa pun; dipakai untuk mencocokkan nama metode bayar atau asal transaksi */
export const findFlexParamIdsByName = async (type_param: string, names: string[], t?: Transaction): Promise<string[]> => {
  const rows = await FlexParam.findAll({
    where: {
      [Op.and]: [
        { type_param },
        where(fn('upper', fn('trim', col('value_param'))), { [Op.in]: names.map((name) => name.trim().toUpperCase()) }),
      ],
    },
    attributes: ['id'],
    paranoid: false,
    transaction: t,
  });
  return rows.map((row) => row.id);
};

// cek duplikat value_param dalam type_param+owner_id (kategori: +cabang) yang sama, exclude id tertentu (untuk update)
// value_param dicocokkan case-insensitive (ILIKE) supaya "Makanan" dan "makanan" dianggap sama
export const findDuplicateFlexParam = async (
  type_param: string,
  value_param: string,
  owner_id: string | null,
  t?: Transaction,
  excludeId?: string,
  company_id: string | null = null
) => {
  return FlexParam.findOne({
    where: {
      type_param,
      value_param: { [Op.iLike]: value_param },
      owner_id,
      company_id,
      ...(excludeId && { id: { [Op.ne]: excludeId } }),
    },
    transaction: t,
  });
};

export const findFlexParamsByType = async (
  type_param: string,
  where: WhereOptions,
  order: OrderItem[],
  page: number,
  limit: number,
  t?: Transaction
) => {
  return FlexParam.findAndCountAll({
    where: { [Op.and]: [{ type_param }, where] },
    order: order.length ? order : [['value_param', 'ASC']],
    limit,
    offset: (page - 1) * limit,
    transaction: t,
  });
};

export const findFlexParamsByHeaderId = async (
  header_id: string,
  where: WhereOptions,
  order: OrderItem[],
  page: number,
  limit: number,
  t?: Transaction
) => {
  return FlexParam.findAndCountAll({
    where: { [Op.and]: [{ header_id }, where] },
    order: order.length ? order : [['created_at', 'DESC'], ['id', 'DESC']],
    limit,
    offset: (page - 1) * limit,
    transaction: t,
  });
};

// ambil flex_params by type_param + owner_id, dengan pagination di level DB.
// dipakai role-menu-permissions untuk listing role (type_param=ROLE_OWNER) milik 1 owner.
export const findFlexParamsByTypeAndOwner = async (
  type_param: string,
  owner_id: string,
  where: WhereOptions,
  order: OrderItem[],
  page: number,
  limit: number,
  t?: Transaction
) => {
  return FlexParam.findAndCountAll({
    where: { [Op.and]: [{ type_param, owner_id }, where] },
    order: order.length ? order : [['created_at', 'DESC'], ['id', 'DESC']],
    limit,
    offset: (page - 1) * limit,
    transaction: t,
  });
};

// ambil flex_params by kumpulan id + type_param tertentu.
// dipakai untuk resolve detail menu (type_param=MENU_APP_LUMA) dari daftar id sekaligus,
// tanpa filter owner_id karena menu bersifat master global (owner_id-nya null)
export const findFlexParamsByIdsAndType = async (
  ids: string[],
  type_param: string,
  t?: Transaction
) => {
  if (ids.length === 0) return [];

  return FlexParam.findAll({
    where: { id: ids, type_param },
    order: [['value_param', 'ASC']],
    transaction: t,
  });
};

export const updateFlexParam = async (id: string, data: Partial<FlexParamCreationAttributes>, t?: Transaction) => {
  return FlexParam.update(data, { where: { id }, transaction: t });
};

export const deleteFlexParam = async (id: string, t?: Transaction) => {
  return FlexParam.destroy({ where: { id }, transaction: t });
};

/** Kategori produk milik beberapa cabang sekaligus */
export const findBranchCategories = async (company_ids: string[], t: Transaction) => {
  return FlexParam.findAll({ where: { type_param: 'CATEGORY_OWNER', company_id: company_ids }, transaction: t });
};

export const bulkCreateFlexParams = async (data: FlexParamCreationAttributes[], t: Transaction) => {
  return FlexParam.bulkCreate(data, { transaction: t });
};

const COPIED_FIELDS = ['value_param', 'description', 'icon', 'color_icon', 'color_bg_icon', 'source_param_id', 'updated_by'] as const;

/** Nilainya beda-beda per kategori, jadi memakai bulkCreate + updateOnDuplicate supaya cukup 1 query */
export const bulkUpdateCopiedFlexParams = async (items: FlexParamCreationAttributes[], t: Transaction) => {
  if (items.length === 0) return [];
  return FlexParam.bulkCreate(items, { updateOnDuplicate: [...COPIED_FIELDS], transaction: t });
};
