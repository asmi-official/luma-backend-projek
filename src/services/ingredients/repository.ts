import { Transaction, WhereOptions, OrderItem, Op } from 'sequelize';
import Ingredient, { IngredientCreationAttributes } from './model';
import ProductIngredient from '../product-ingredients/model';
import Product from '../products/model';
import FlexParam from '../flex-params/model';

// dibuat baru tiap dipakai: sequelize menulis ke objek include, jadi satu objek
// tidak boleh dipasang di dua tempat
const unitInclude = () => ({
  model: FlexParam,
  as: 'unit',
  attributes: ['id', 'value_param', 'description', 'header_id', 'conversion'],
  required: false,
});

// separate: daftar produk diambil lewat query terpisah supaya limit pagination tetap per bahan.
// required pada product: produk yang sudah dihapus tidak ikut
const includeRelations = [
  unitInclude(),
  {
    model: ProductIngredient,
    as: 'products',
    attributes: ['id', 'ingredient_id', 'product_id', 'quantity', 'unit_id'],
    separate: true,
    order: [['created_at', 'ASC']] as OrderItem[],
    include: [
      { model: Product, as: 'product', attributes: ['id', 'sku', 'name', 'unit'], required: true },
      unitInclude(),
    ],
  },
];

export const createIngredient = async (data: IngredientCreationAttributes, t?: Transaction) => {
  return Ingredient.create(data, { transaction: t });
};

export const findAllIngredients = async (
  where: WhereOptions,
  order: OrderItem[],
  page: number,
  limit: number,
  t?: Transaction
) => {
  return Ingredient.findAndCountAll({
    where,
    include: includeRelations,
    order: order.length ? order : [['name', 'ASC']],
    limit,
    offset: (page - 1) * limit,
    distinct: true,
    transaction: t,
  });
};

export const findIngredientById = async (id: string, t?: Transaction) => {
  return Ingredient.findByPk(id, { include: includeRelations, transaction: t });
};

// urutan id tetap, supaya dua transaksi yang memakai bahan sama tidak saling mengunci (deadlock)
export const lockIngredients = async (ids: string[], owner_id: string, t: Transaction) => {
  if (ids.length === 0) return [];

  return Ingredient.findAll({
    where: { id: ids, owner_id },
    order: [['id', 'ASC']],
    transaction: t,
    lock: t.LOCK.UPDATE,
  });
};

export const findIngredientByName = async (
  name: string,
  owner_id: string,
  t?: Transaction,
  excludeId?: string
) => {
  return Ingredient.findOne({
    where: {
      // % dan _ di nama tidak boleh dianggap wildcard
      name: { [Op.iLike]: name.replace(/[\\%_]/g, '\\$&') },
      owner_id,
      ...(excludeId && { id: { [Op.ne]: excludeId } }),
    },
    transaction: t,
  });
};

export const updateIngredient = async (
  id: string,
  data: Partial<IngredientCreationAttributes>,
  t?: Transaction
) => {
  return Ingredient.update(data, { where: { id }, transaction: t });
};

export const deleteIngredient = async (id: string, deleted_by: string, t?: Transaction) => {
  await Ingredient.update({ deleted_by }, { where: { id }, transaction: t });
  return Ingredient.destroy({ where: { id }, transaction: t });
};
