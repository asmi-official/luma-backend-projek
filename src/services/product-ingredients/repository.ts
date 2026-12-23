import { Transaction } from 'sequelize';
import ProductIngredient, { ProductIngredientCreationAttributes } from './model';
import Ingredient from '../ingredients/model';

export type RecipeRow = ProductIngredient & { ingredient: Ingredient };

// takaran banyak produk sekaligus. bahan yang sudah dihapus tidak ikut
export const findRecipesByProductIds = async (product_ids: string[], owner_id: string, t?: Transaction) => {
  if (product_ids.length === 0) return [];

  return (await ProductIngredient.findAll({
    where: { product_id: product_ids, owner_id },
    include: [{ model: Ingredient, as: 'ingredient', required: true }],
    transaction: t,
  })) as RecipeRow[];
};

// daftar yang dikirim jadi acuan penuh: takaran lama bahan ini dibuang lalu ditulis ulang
export const replaceIngredientProducts = async (
  ingredient_id: string,
  rows: ProductIngredientCreationAttributes[],
  t: Transaction
) => {
  await ProductIngredient.destroy({ where: { ingredient_id }, transaction: t });
  if (rows.length > 0) await ProductIngredient.bulkCreate(rows, { transaction: t });
};
