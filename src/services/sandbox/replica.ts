import { randomUUID } from 'node:crypto';
import { col, fn, literal, Op, type Order, type Transaction } from 'sequelize';
import Company from '../company/model';
import FlexParam from '../flex-params/model';
import Inventory from '../inventory/model';
import InventoryItem from '../inventory-items/model';
import Karyawan from '../karyawan/model';
import KaryawanBranch from '../karyawan-branches/model';
import PaymentMethod from '../payment-methods/model';
import Product from '../products/model';
import Promo from '../promos/model';
import TransactionItem from '../transaction-items/model';
import { createBranches } from './branches';
import { pickBranches, pickEmployees, pickProducts } from './selection';
import type { EmployeeSeed, SeedContext, SeededBusiness } from './types';

/**
 * Salinan sebagian usaha asli untuk key uji coba, supaya developer mencoba dengan kasus bisnis yang sebenarnya.
 * Banyaknya dibatasi di selection.ts.
 *
 * Hanya kolom yang disebut di sini yang ikut. Harga modal, catatan, penjualan, belanja, dan data pribadi karyawan
 * sengaja tidak disalin, begitu juga kunci Midtrans, akun sosial media, dan key.
 */

const COST_RATIO = 0.6;

/** Harga modal karangan yang masih wajar, supaya hitungan laba di Dashboard tetap bisa dicoba */
const sampleCost = (sell_price: string | number): number => Math.round(Number(sell_price) * COST_RATIO);

/** Id lama ke id baru, disiapkan lebih dulu supaya tiap tabel cukup sekali bulkCreate */
const renumber = (rows: { id: string }[]) => {
  const ids = new Map(rows.map((row) => [row.id, randomUUID() as string]));
  return (id: string | null | undefined): string | null => (id && ids.get(id)) || null;
};

const COMPANY_ORDER: Order = [['company_cabang', 'ASC'], ['created_at', 'ASC']];

/** Penjualan percobaan lewat Midtrans Sandbox tidak menunjukkan produk mana yang laku */
const countSold = async (owner_id: string, transaction: Transaction): Promise<Map<string, number>> => {
  const rows = (await TransactionItem.findAll({
    where: { owner_id, transaction_id: { [Op.notIn]: literal('(SELECT id FROM transactions WHERE owner_id = "TransactionItem"."owner_id" AND is_test)') } },
    attributes: ['product_id', [fn('SUM', col('quantity')), 'sold']],
    group: ['product_id'],
    raw: true,
    transaction,
  })) as unknown as { product_id: string | null; sold: string }[];
  return new Map(rows.map(({ product_id, sold }) => [product_id ?? '', Number(sold)]));
};

/** Cabang dan produk yang disalin. Katalognya dibaca ringkas dulu, baru yang terpilih dibaca lengkap */
const selectRows = async (owner_id: string, transaction: Transaction) => {
  const all = { where: { owner_id }, transaction };
  const companies = await Company.findAll({ ...all, order: COMPANY_ORDER });
  const products = await Product.findAll({ ...all, attributes: ['id', 'company_id', 'category_id', 'promo_id', 'stock', 'active'] });
  const activePromos = await Promo.findAll({ where: { owner_id, status: 'Aktif' }, attributes: ['id'], transaction });
  const ingredients = await InventoryItem.findAll({ ...all, attributes: ['product_id'] });
  const sold = await countSold(owner_id, transaction);

  const branches = pickBranches(companies, products);
  const branchIds = new Set(branches.map((branch) => branch.id));
  const promoIds = new Set(activePromos.map((promo) => promo.id));
  const withIngredient = new Set(ingredients.map((item) => item.product_id));
  const candidates = products
    .filter(({ company_id }) => company_id && branchIds.has(company_id))
    .map(({ id, company_id, category_id, promo_id, stock, active }) => ({
      id, company_id, category_id, stock, active,
      has_promo: !!promo_id && promoIds.has(promo_id),
      has_ingredient: withIngredient.has(id),
      sold: sold.get(id) ?? 0,
    }));
  return { branches, productIds: pickProducts(candidates) };
};

/** Kategori, promo, dan bahan ikut hanya kalau dipakai produk yang terpilih */
const readBusiness = async (owner_id: string, { t: transaction }: SeedContext) => {
  const { branches, productIds } = await selectRows(owner_id, transaction);
  const products = await Product.findAll({ where: { owner_id, id: productIds }, transaction });
  const inventoryItems = await InventoryItem.findAll({ where: { owner_id, product_id: productIds }, transaction });
  const used = (ids: (string | null | undefined)[]) => ({ where: { owner_id, id: [...new Set(ids.flatMap((id) => id ?? []))] }, transaction });

  const employees = pickEmployees(
    await Karyawan.findAll({ where: { owner_id, branch_id: branches.map((branch) => branch.id) }, order: [['created_at', 'ASC']], transaction })
  );
  return {
    companies: branches,
    products,
    inventoryItems,
    categories: await FlexParam.findAll(used(products.map((product) => product.category_id))),
    promos: await Promo.findAll(used(products.map((product) => product.promo_id))),
    inventories: await Inventory.findAll(used(inventoryItems.map((item) => item.inventory_id))),
    methods: await PaymentMethod.findAll({ where: { owner_id, active: true }, transaction }),
    employees,
    employeeBranches: await KaryawanBranch.findAll({ where: { owner_id, karyawan_id: employees.map((employee) => employee.id) }, transaction }),
  };
};

type Source = Awaited<ReturnType<typeof readBusiness>>;
type NewId = (id: string | null | undefined) => string | null;

const copyCatalog = async ({ t, own }: SeedContext, source: Source, newBranch: NewId) => {
  const [newCategory, newPromo, newProduct] = [renumber(source.categories), renumber(source.promos), renumber(source.products)];

  await FlexParam.bulkCreate(
    source.categories.map(({ id, type_param, value_param, description, company_id, photo_url, level, icon, color_icon, color_bg_icon, active }) => ({
      type_param, value_param, description, photo_url, level, icon, color_icon, color_bg_icon, active,
      ...own,
      id: newCategory(id)!,
      company_id: newBranch(company_id),
    })),
    { transaction: t }
  );
  const promos = await Promo.bulkCreate(
    source.promos.map((promo) => {
      const { name, description, discount_type, discount_value, discount_text, discount_description, start_date, end_date, start_time, end_time, status } = promo;
      return {
        name, description, discount_type, discount_value, discount_text, discount_description, start_date, end_date, start_time, end_time, status,
        ...own,
        id: newPromo(promo.id)!,
        company_id: newBranch(promo.company_id),
      };
    }),
    { transaction: t }
  );
  const products = await Product.bulkCreate(
    source.products.map((product) => {
      const { sku, name, category, unit, sell_price, stock, made_to_order, bulk_price, pack_unit, pack_size, pack_price, min_order, lead_time_days, description, promo_discount, active, photo_url } = product;
      return {
        // photo_id sengaja kosong: menghapus produk contoh tidak boleh ikut menghapus file foto aslinya
        sku, name, category, unit, sell_price, stock, made_to_order, bulk_price, pack_unit, pack_size, pack_price, min_order, lead_time_days, description, promo_discount, active, photo_url,
        ...own,
        id: newProduct(product.id)!,
        cost_price: sampleCost(sell_price),
        category_id: newCategory(product.category_id),
        promo_id: newPromo(product.promo_id),
        company_id: newBranch(product.company_id),
      };
    }),
    { transaction: t }
  );
  return { promos, products, newProduct };
};

const copyInventories = async ({ t, own }: SeedContext, source: Source, newBranch: NewId, newProduct: NewId): Promise<void> => {
  const inventories = source.inventories.filter(({ company_id }) => newBranch(company_id));
  const newInventory = renumber(inventories);

  await Inventory.bulkCreate(
    inventories.map(({ id, company_id, name, unit_id, stock, remaining_stock }) => ({
      name, unit_id, stock, remaining_stock,
      ...own,
      id: newInventory(id)!,
      company_id: newBranch(company_id)!,
    })),
    { transaction: t }
  );
  await InventoryItem.bulkCreate(
    source.inventoryItems.flatMap((item) => {
      const [inventory_id, product_id] = [newInventory(item.inventory_id), newProduct(item.product_id)];
      return inventory_id && product_id ? [{ ...own, inventory_id, product_id, quantity: item.quantity, unit_id: item.unit_id }] : [];
    }),
    { transaction: t }
  );
};

const employeeSeeds = ({ employees, employeeBranches }: Source, newBranch: NewId): EmployeeSeed[] =>
  employees.flatMap(({ id, role, active, branch_id }) => {
    const branch = newBranch(branch_id);
    if (!branch) return [];
    const access = employeeBranches.filter((row) => row.karyawan_id === id).flatMap((row) => newBranch(row.company_id) ?? []);
    return [{ role, active, branch_id: branch, access_branch_ids: access }];
  });

/** null kalau usaha aslinya belum punya produk, karena belum ada yang bisa dicoba */
export const copyBusiness = async (context: SeedContext, source_owner_id: string): Promise<SeededBusiness | null> => {
  const source = await readBusiness(source_owner_id, context);
  if (source.products.length === 0 || source.companies.length === 0) return null;

  const branchIds = await createBranches(context, source.companies);
  const branchById = new Map(source.companies.map((company, index) => [company.id, branchIds[index]!]));
  const newBranch: NewId = (id) => (id && branchById.get(id)) || null;

  const { promos, products, newProduct } = await copyCatalog(context, source, newBranch);
  await copyInventories(context, source, newBranch, newProduct);

  return {
    branches: branchIds.map((id, index) => ({
      id,
      tax_rate: Number(source.companies[index]!.tax_rate),
      products: products.filter((product) => product.company_id === id),
      promos: promos.filter((promo) => promo.company_id === id),
    })),
    employees: employeeSeeds(source, newBranch),
    payment_param_ids: source.methods.length > 0 ? source.methods.flatMap((method) => method.key_payment_param_id ?? []) : null,
  };
};
