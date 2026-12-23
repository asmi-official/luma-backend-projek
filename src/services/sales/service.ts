import { Transaction, WhereOptions, OrderItem, Op } from 'sequelize';
import {
  buildSaleSearch,
  createSale,
  findAllSales,
  findSaleById,
  findSaleByReference,
  lockSaleReference,
  sumSales,
} from './repository';
import { SALE_PAYMENT_METHODS } from './model';
import { CreateSaleInput } from './types';
import { resolveOwnerId } from '../products/service';
import { lockProducts, updateProduct } from '../products/repository';
import { lockIngredients, updateIngredient } from '../ingredients/repository';
import { getProductRecipes } from '../product-ingredients/service';
import { bulkCreateInventories } from '../inventory/repository';
import { InventoryCreationAttributes, STOCK_OUT } from '../inventory/model';
import { resolveCompanyId } from '../company/service';
import { findUserById } from '../users/repository';
import { generateSerialNumber } from '../naming-series/service';
import { BadRequestError, ConflictError, NotFoundError } from '../../utils/app-error';
import { assertUuid, formatQuantity, roundQuantity } from '../../utils/quantity';

type Requester = { user_id: string; role: string; email: string };

// PPN, sama dengan TAX_RATE di halaman Kasir
const TAX_RATE = 0.1;
const MAX_ITEM_QUANTITY = 100_000;

const parseItems = (items: CreateSaleInput['items']): Map<string, number> => {
  if (!Array.isArray(items) || items.length === 0) {
    throw new BadRequestError('Validasi gagal', [{ field: 'items', message: 'Pesanan wajib berisi minimal 1 produk' }]);
  }

  const quantities = new Map<string, number>();
  items.forEach((item, i) => {
    const product_id = assertUuid(item?.product_id, `items[${i}].product_id`, 'Produk');
    const quantity = Number(item.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_ITEM_QUANTITY) {
      throw new BadRequestError('Validasi gagal', [
        { field: `items[${i}].quantity`, message: 'Jumlah harus berupa angka bulat lebih dari 0' },
      ]);
    }
    quantities.set(product_id, (quantities.get(product_id) ?? 0) + quantity);
  });

  return quantities;
};

// catat penjualan dan potong stoknya dalam satu transaksi database:
// - produk dengan takaran bahan → stok tiap bahan berkurang takaran x jumlah terjual
// - produk tanpa takaran        → stok produk berkurang sebanyak jumlah terjual
// tiap pengurangan ikut tercatat di inventories. gagal di mana pun = tidak ada yang berubah
export const createSaleService = async (input: CreateSaleInput, requester: Requester, t: Transaction) => {
  const client_reference = assertUuid(input.client_reference, 'client_reference', 'client_reference');
  if (!SALE_PAYMENT_METHODS.includes(input.payment_method)) {
    throw new BadRequestError('Validasi gagal', [
      { field: 'payment_method', message: `Metode bayar harus salah satu dari: ${SALE_PAYMENT_METHODS.join(', ')}` },
    ]);
  }
  const quantities = parseItems(input.items);

  const { owner_id, company_code } = await resolveOwnerId(requester, t);

  await lockSaleReference(client_reference, t);
  const existing = await findSaleByReference(client_reference, owner_id, t);
  if (existing) return existing;

  const products = await lockProducts(Array.from(quantities.keys()), owner_id, t);
  if (products.length !== quantities.size) throw new NotFoundError('Produk tidak ditemukan');

  const recipes = await getProductRecipes(products.map((product) => product.id), owner_id, t);

  // satu bahan bisa dipakai beberapa produk di pesanan yang sama, jadi dijumlahkan dulu
  const needs = new Map<string, { quantity: number; unit: string }>();
  for (const product of products) {
    for (const { ingredient, unit, quantity_per_product } of recipes.get(product.id) ?? []) {
      const need = needs.get(ingredient.id) ?? { quantity: 0, unit: unit.value_param };
      need.quantity += quantity_per_product * quantities.get(product.id)!;
      needs.set(ingredient.id, need);
    }
  }
  const ingredients = await lockIngredients(Array.from(needs.keys()), owner_id, t);
  // bahannya baru saja dihapus orang lain
  if (ingredients.length !== needs.size) throw new ConflictError('Daftar bahan berubah, silakan coba lagi');

  const problems: string[] = [];
  for (const product of products) {
    if (!product.active) problems.push(`${product.name} sedang tidak aktif`);
    else if (!recipes.has(product.id) && product.stock < quantities.get(product.id)!) {
      problems.push(`Stok ${product.name} tersisa ${formatQuantity(product.stock)}`);
    }
  }
  for (const ingredient of ingredients) {
    const need = needs.get(ingredient.id)!;
    need.quantity = roundQuantity(need.quantity);
    if (ingredient.stock < need.quantity) {
      problems.push(
        `Bahan ${ingredient.name} tersisa ${formatQuantity(ingredient.stock)} ${need.unit}, butuh ${formatQuantity(need.quantity)} ${need.unit}`
      );
    }
  }
  if (problems.length > 0) {
    throw new ConflictError('Stok tidak mencukupi', problems.map((message) => ({ field: 'items', message })));
  }

  const lines = products.map((product) => {
    const quantity = quantities.get(product.id)!;
    return { product, quantity, amount: Number(product.sell_price) * quantity };
  });
  const subtotal = lines.reduce((sum, line) => sum + line.amount, 0);
  const tax = Math.round(subtotal * TAX_RATE);
  const total = subtotal + tax;
  if (Math.abs(Number(input.total) - total) >= 0.01 || !Number.isFinite(Number(input.total))) {
    throw new ConflictError('Harga produk sudah berubah', [
      { field: 'total', message: `Harga produk sudah berubah, total sekarang Rp ${formatQuantity(total)}. Periksa lagi pesanannya` },
    ]);
  }

  const id = crypto.randomUUID();
  const company_id = await resolveCompanyId(requester, owner_id, t);
  const cashier = await findUserById(requester.user_id, t);
  const sale_number = await generateSerialNumber('SALE', owner_id, 'TRX', new Date().getFullYear(), company_code, t);
  const audit = { created_by: requester.email, updated_by: requester.email };

  await createSale(
    {
      id,
      sale_number,
      client_reference,
      company_id,
      cashier_name: cashier?.full_name ?? requester.email,
      payment_method: input.payment_method,
      subtotal: subtotal.toFixed(2),
      tax: tax.toFixed(2),
      total: total.toFixed(2),
      user_id: requester.user_id,
      owner_id,
      ...audit,
    },
    lines.map(({ product, quantity, amount }) => ({
      sale_id: id,
      product_id: product.id,
      product_name: product.name,
      quantity,
      unit_price: String(product.sell_price),
      subtotal: amount.toFixed(2),
      owner_id,
    })),
    t
  );

  const movement = {
    company_id,
    sale_id: id,
    type_of_adjustment: STOCK_OUT,
    reason: 'Penjualan',
    notes: sale_number,
    status_document: 'Selesai' as const,
    user_id: requester.user_id,
    owner_id,
    ...audit,
  };
  const movements: InventoryCreationAttributes[] = [];

  for (const { product, quantity } of lines) {
    if (recipes.has(product.id)) continue;
    await updateProduct(product.id, { stock: product.stock - quantity, updated_by: requester.email }, t);
    movements.push({ ...movement, product_id: product.id, stock: quantity });
  }
  for (const ingredient of ingredients) {
    const { quantity } = needs.get(ingredient.id)!;
    await updateIngredient(
      ingredient.id,
      { stock: roundQuantity(ingredient.stock - quantity), updated_by: requester.email },
      t
    );
    movements.push({ ...movement, ingredient_id: ingredient.id, stock: quantity });
  }
  await bulkCreateInventories(movements, t);

  return findSaleById(id, t);
};

export const getAllSalesService = async (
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
  const effectiveWhere = { ...where, owner_id, ...(keyword && { [Op.and]: [buildSaleSearch(keyword)] }) };

  const { rows, count } = await findAllSales(effectiveWhere, order, page, limit, t);
  return { rows, count, total_sales: await sumSales(effectiveWhere, t) };
};
