import { Transaction } from 'sequelize';
import FlexParam, { UNIT_TYPE_PARAM } from '../flex-params/model';
import { findFlexParamsByIdsAndType } from '../flex-params/repository';
import { findRecipesByProductIds, RecipeRow } from './repository';
import { BadRequestError } from '../../utils/app-error';
import { roundQuantity } from '../../utils/quantity';

// master satuan bersifat global (owner_id null), dibaca sekali per request
export const findUnits = async (ids: string[], t: Transaction): Promise<Map<string, FlexParam>> => {
  const units = await findFlexParamsByIdsAndType(Array.from(new Set(ids)), UNIT_TYPE_PARAM, t);
  return new Map(units.filter((unit) => unit.owner_id === null).map((unit) => [unit.id, unit]));
};

// satuan sejenis punya satuan dasar yang sama (gram & ons → kg)
const baseUnitId = (unit: FlexParam): string => unit.header_id ?? unit.id;

export const convertQuantity = (quantity: number, from: FlexParam, to: FlexParam): number => {
  if (from.id === to.id) return quantity;

  if (baseUnitId(from) !== baseUnitId(to)) {
    throw new BadRequestError(`Satuan ${from.value_param} tidak bisa diubah ke ${to.value_param}`);
  }

  return (quantity * Number(from.conversion)) / Number(to.conversion);
};

export interface ProductRecipeItem {
  ingredient: RecipeRow['ingredient'];
  unit: FlexParam;             // satuan stok bahan
  quantity_per_product: number; // sudah dalam satuan stok bahan
}

// takaran tiap produk, jumlahnya sudah dikonversi ke satuan stok bahannya.
// produk tanpa takaran tidak ada di Map
export const getProductRecipes = async (
  product_ids: string[],
  owner_id: string,
  t: Transaction
): Promise<Map<string, ProductRecipeItem[]>> => {
  const rows = await findRecipesByProductIds(product_ids, owner_id, t);
  const units = await findUnits(rows.flatMap((row) => [row.unit_id, row.ingredient.unit_id]), t);
  const recipes = new Map<string, ProductRecipeItem[]>();

  for (const row of rows) {
    const unit = units.get(row.ingredient.unit_id);
    const recipeUnit = units.get(row.unit_id);
    if (!unit || !recipeUnit) throw new BadRequestError(`Satuan bahan ${row.ingredient.name} tidak ditemukan`);

    const items = recipes.get(row.product_id) ?? [];
    items.push({
      ingredient: row.ingredient,
      unit,
      quantity_per_product: convertQuantity(row.quantity, recipeUnit, unit),
    });
    recipes.set(row.product_id, items);
  }

  return recipes;
};

// berapa produk yang masih bisa dijual: dibatasi bahan yang paling cepat habis
export const countSellable = (recipe: ProductRecipeItem[]): number =>
  Math.min(
    ...recipe.map(({ ingredient, quantity_per_product }) =>
      // dibulatkan dulu supaya 0.3 / 0.1 = 2.9999999999999996 tetap dihitung 3
      Math.floor(roundQuantity(ingredient.stock / quantity_per_product))
    )
  );
