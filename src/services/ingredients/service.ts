import { Transaction, WhereOptions, OrderItem, Op } from 'sequelize';
import {
  createIngredient,
  deleteIngredient,
  findAllIngredients,
  findIngredientById,
  findIngredientByName,
  updateIngredient,
} from './repository';
import { replaceIngredientProducts } from '../product-ingredients/repository';
import { convertQuantity, findUnits } from '../product-ingredients/service';
import { createInventory } from '../inventory/repository';
import { STOCK_IN } from '../inventory/model';
import { resolveOwnerId } from '../products/service';
import { findProductsByIds } from '../products/repository';
import { resolveCompanyId } from '../company/service';
import { NotFoundError, BadRequestError, ConflictError } from '../../utils/app-error';
import { assertUuid, parseQuantity, roundQuantity } from '../../utils/quantity';
import { CreateIngredientInput, IngredientProductInput, UpdateIngredientInput } from './types';

type Requester = { user_id: string; role: string; email: string };

const assertUniqueName = async (name: string, owner_id: string, t: Transaction, excludeId?: string) => {
  if (await findIngredientByName(name, owner_id, t, excludeId)) {
    throw new ConflictError('Nama bahan sudah digunakan', [
      { field: 'name', message: 'Nama bahan sudah digunakan' },
    ]);
  }
};

// simpan daftar produk yang memakai bahan ini beserta takarannya (sync penuh)
const syncProducts = async (
  ingredient: { id: string; unit_id: string },
  items: IngredientProductInput[],
  owner_id: string,
  email: string,
  t: Transaction
): Promise<void> => {
  if (!Array.isArray(items)) {
    throw new BadRequestError('Validasi gagal', [{ field: 'products', message: 'products harus berupa array' }]);
  }

  const productIds = items.map((item, i) => assertUuid(item?.product_id, `products[${i}].product_id`, 'Produk'));
  const unitIds = items.map((item, i) => assertUuid(item.unit_id, `products[${i}].unit_id`, 'Satuan'));

  const products = await findProductsByIds(productIds, owner_id, t);
  const ownedIds = new Set(products.map((product) => product.id));
  const units = await findUnits([ingredient.unit_id, ...unitIds], t);
  const stockUnit = units.get(ingredient.unit_id)!;

  const rows = items.map((item, i) => {
    const fail = (field: string, message: string) =>
      new BadRequestError('Validasi gagal', [{ field: `products[${i}].${field}`, message }]);

    if (!ownedIds.has(item.product_id)) throw fail('product_id', 'Produk tidak ditemukan');
    if (productIds.indexOf(item.product_id) !== i) throw fail('product_id', 'Produk sudah ada di daftar');

    const quantity = parseQuantity(item.quantity, `products[${i}].quantity`, { positive: true });
    const unit = units.get(item.unit_id);
    if (!unit) throw fail('unit_id', 'Satuan tidak ditemukan');
    if ((unit.header_id ?? unit.id) !== (stockUnit.header_id ?? stockUnit.id)) {
      throw fail('unit_id', `Satuan harus sejenis dengan ${stockUnit.value_param}`);
    }
    // lebih kecil dari ketelitian stok berarti tidak akan pernah mengurangi apa pun
    if (roundQuantity(convertQuantity(quantity, unit, stockUnit)) <= 0) {
      throw fail('quantity', 'Takaran terlalu kecil');
    }

    return {
      product_id: item.product_id,
      ingredient_id: ingredient.id,
      quantity,
      unit_id: item.unit_id,
      owner_id,
      created_by: email,
      updated_by: email,
    };
  });

  await replaceIngredientProducts(ingredient.id, rows, t);
};

export const createIngredientService = async (input: CreateIngredientInput, requester: Requester, t: Transaction) => {
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!name) throw new BadRequestError('Validasi gagal', [{ field: 'name', message: 'Nama bahan wajib diisi' }]);

  const unit_id = assertUuid(input.unit_id, 'unit_id', 'Satuan');
  const stock = parseQuantity(input.stock ?? 0, 'stock');

  const { owner_id } = await resolveOwnerId(requester, t);
  await assertUniqueName(name, owner_id, t);

  if (!(await findUnits([unit_id], t)).has(unit_id)) {
    throw new BadRequestError('Validasi gagal', [{ field: 'unit_id', message: 'Satuan tidak ditemukan' }]);
  }

  const ingredient = await createIngredient(
    {
      name,
      unit_id,
      stock,
      user_id: requester.user_id,
      owner_id,
      created_by: requester.email,
      updated_by: requester.email,
    },
    t
  );

  // stok awal ikut tercatat, supaya riwayat stok bahan lengkap dari nol
  if (stock > 0) {
    await createInventory(
      {
        company_id: await resolveCompanyId(requester, owner_id, t),
        ingredient_id: ingredient.id,
        type_of_adjustment: STOCK_IN,
        stock,
        reason: 'Stok Awal',
        status_document: 'Selesai',
        user_id: requester.user_id,
        owner_id,
        created_by: requester.email,
        updated_by: requester.email,
      },
      t
    );
  }

  if (input.products) await syncProducts(ingredient, input.products, owner_id, requester.email, t);

  return findIngredientById(ingredient.id, t);
};

export const getAllIngredientsService = async (
  requester: { user_id: string; role: string },
  where: WhereOptions,
  order: OrderItem[],
  page: number,
  limit: number,
  t: Transaction,
  search?: string
) => {
  const { owner_id } = await resolveOwnerId(requester, t);
  const keyword = search?.trim();

  return findAllIngredients(
    { ...where, owner_id, ...(keyword && { [Op.and]: [{ name: { [Op.iLike]: `%${keyword}%` } }] }) },
    order,
    page,
    limit,
    t
  );
};

export const getIngredientByIdService = async (
  id: string,
  requester: { user_id: string; role: string },
  t: Transaction
) => {
  const { owner_id } = await resolveOwnerId(requester, t);
  const ingredient = await findIngredientById(assertUuid(id, 'id', 'ID'), t);

  if (!ingredient || ingredient.owner_id !== owner_id) throw new NotFoundError('Bahan tidak ditemukan');

  return ingredient;
};

export const updateIngredientService = async (
  id: string,
  input: UpdateIngredientInput,
  requester: Requester,
  t: Transaction
) => {
  const ingredient = await getIngredientByIdService(id, requester, t);

  // angka stok, riwayat, dan takaran semuanya memakai satuan ini
  if (input.unit_id !== undefined && input.unit_id !== ingredient.unit_id) {
    throw new BadRequestError('Validasi gagal', [
      { field: 'unit_id', message: 'Satuan bahan tidak dapat diubah setelah dibuat' },
    ]);
  }

  let name = ingredient.name;
  if (input.name !== undefined) {
    name = typeof input.name === 'string' ? input.name.trim() : '';
    if (!name) throw new BadRequestError('Validasi gagal', [{ field: 'name', message: 'Nama bahan wajib diisi' }]);
    await assertUniqueName(name, ingredient.owner_id, t, id);
  }

  await updateIngredient(id, { name, updated_by: requester.email }, t);
  if (input.products !== undefined) {
    await syncProducts(ingredient, input.products, ingredient.owner_id, requester.email, t);
  }

  return findIngredientById(id, t);
};

export const deleteIngredientService = async (id: string, requester: Requester, t: Transaction) => {
  await getIngredientByIdService(id, requester, t);
  // tanpa takaran, produknya kembali memakai stok produk biasa
  await replaceIngredientProducts(id, [], t);
  await deleteIngredient(id, requester.email, t);
};
