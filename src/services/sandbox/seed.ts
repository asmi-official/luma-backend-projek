import { randomUUID } from 'node:crypto';
import type { Transaction } from 'sequelize';
import { SIMULATED_SERVER_KEY } from '../../clients/midtrans-simulator';
import { encrypt } from '../../utils/encryption';
import { wibDate } from '../../utils/time';
import { createCompanyService } from '../company/service';
import FlexParam, { TRANSACTION_SOURCE_TYPE_PARAM, UNIT_TYPE_PARAM } from '../flex-params/model';
import { findFlexParamIdsByName } from '../flex-params/repository';
import Inventory from '../inventory/model';
import InventoryItem from '../inventory-items/model';
import Karyawan from '../karyawan/model';
import KaryawanBranch from '../karyawan-branches/model';
import PaymentGateway from '../payment-gateway/model';
import PaymentMethod from '../payment-methods/model';
import {
  CASH_VALUE_PARAM,
  EWALLET_VALUE_PARAM,
  getPaymentMethodNames,
  PAYMENT_METHOD_TYPE_PARAM,
  QRIS_VALUE_PARAM,
  VA_VALUE_PARAM,
} from '../payment-methods/service';
import Product from '../products/model';
import Promo from '../promos/model';
import PurchaseItem from '../purchase-items/model';
import Purchase from '../purchases/model';
import TransactionItem from '../transaction-items/model';
import SalesTransaction from '../transactions/model';
import { getPromoPrice, getTotals } from '../transactions/pricing';
import { OWNER_ROLE } from '../users/model';
import { BRANCHES, CATEGORIES, EMPLOYEES, INVENTORIES, PRODUCTS, PROMO, PURCHASES, SALES_PER_BRANCH } from './sample-data';

const CREATED_BY = 'Data contoh';
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

type Context = {
  t: Transaction;
  now: number;
  /** Kolom pemilik yang sama di semua tabel */
  own: { owner_id: string; user_id: string; created_by: string; updated_by: string };
};

const seedBranches = async ({ t, own }: Context): Promise<string[]> => {
  const ids: string[] = [];
  // Pusat lebih dulu, karena cabang menunjuk ke Pusat
  for (const branch of BRANCHES) {
    const company = await createCompanyService(
      { ...branch, ...own, company_cabang: ids.length > 0, header_id: ids[0] ?? null },
      { user_id: own.owner_id, role: OWNER_ROLE },
      t
    );
    ids.push(company.id);
  }
  return ids;
};

/** Katalog milik satu cabang, jadi tiap cabang mendapat salinannya sendiri */
const seedCatalog = async ({ t, now, own }: Context, company_id: string, branchNo: number) => {
  const categories = await FlexParam.bulkCreate(
    CATEGORIES.map((category) => ({ ...category, ...own, company_id, type_param: 'CATEGORY_OWNER', level: 1, active: true })),
    { transaction: t }
  );
  const promo = await Promo.create(
    { ...PROMO, ...own, company_id, status: 'Aktif', start_date: wibDate(new Date(now)), end_date: wibDate(new Date(now + 365 * DAY_MS)) },
    { transaction: t }
  );
  const products = await Product.bulkCreate(
    PRODUCTS.map(({ is_promo, ...product }, index) => ({
      ...product,
      ...own,
      company_id,
      sku: `CONTOH-${branchNo}-${String(index + 1).padStart(3, '0')}`,
      category_id: categories.find((category) => category.value_param === product.category)!.id,
      promo_id: is_promo ? promo.id : null,
      active: true,
    })),
    { transaction: t }
  );
  return { promo, products };
};

type Catalog = Awaited<ReturnType<typeof seedCatalog>>;

/** Semua metode aktif. Selain Tunai lewat gateway dengan kunci simulasi, jadi tidak pernah sampai ke Midtrans */
const seedPaymentMethods = async ({ t, own }: Context): Promise<Map<string, string>> => {
  const gateway = await PaymentGateway.create(
    { ...own, provider: 'MIDTRANS', merchant_id: 'SANDBOX', client_key: 'SANDBOX', server_key: encrypt(SIMULATED_SERVER_KEY), is_connected: true },
    { transaction: t }
  );
  const params = await FlexParam.findAll({ where: { type_param: PAYMENT_METHOD_TYPE_PARAM }, order: [['created_at', 'ASC']], transaction: t });
  const paramIds = new Map<string, string>();
  for (const method of [CASH_VALUE_PARAM, QRIS_VALUE_PARAM, VA_VALUE_PARAM, EWALLET_VALUE_PARAM]) {
    const param = params.find((row) => getPaymentMethodNames(method).includes(row.value_param.trim().toUpperCase()));
    if (param) paramIds.set(method, param.id);
  }
  await PaymentMethod.bulkCreate(
    [...paramIds].map(([method, key_payment_param_id]) => ({
      ...own,
      key_payment_param_id,
      payment_gateway_id: method === CASH_VALUE_PARAM ? null : gateway.id,
      active: true,
    })),
    { transaction: t }
  );
  return paramIds;
};

/** Penjualan dua minggu terakhir, supaya daftar transaksi dan Dashboard langsung ada isinya */
const seedSales = async ({ t, now, own }: Context, company_id: string, { promo, products }: Catalog, methods: Map<string, string>) => {
  const [source_id] = await findFlexParamIdsByName(TRANSACTION_SOURCE_TYPE_PARAM, ['LUMA'], t);
  const methodIds = [CASH_VALUE_PARAM, QRIS_VALUE_PARAM].flatMap((method) => methods.get(method) ?? []);
  if (!source_id || methodIds.length === 0) return;

  const sales = Array.from({ length: SALES_PER_BRANCH }, (_, index) => {
    const id = randomUUID();
    const paid_at = new Date(now - (index * 11 + 1) * HOUR_MS);
    const picked = [products[index % products.length]!, products[(index * 3 + 1) % products.length]!];
    const items = [...new Set(picked)].map((product, position) => ({
      transaction_id: id,
      product_id: product.id,
      product_name: product.name,
      quantity: ((index + position) % 3) + 1,
      normal_price: Number(product.sell_price),
      price: getPromoPrice(product, product.promo_id ? promo : undefined),
      cost_price: Number(product.cost_price),
      promo_id: product.promo_id,
      owner_id: own.owner_id,
    }));
    const transaction = {
      ...own,
      ...getTotals(items),
      id,
      transaction_no: `TRX-${wibDate(paid_at).replace(/-/g, '')}-${id.slice(0, 8).toUpperCase()}`,
      source_id,
      payment_method_id: methodIds[index % methodIds.length]!,
      status: 'paid' as const,
      paid_at,
      created_at: paid_at,
      company_id,
    };
    return { transaction, items };
  });
  await SalesTransaction.bulkCreate(sales.map((sale) => sale.transaction), { transaction: t });
  await TransactionItem.bulkCreate(sales.flatMap((sale) => sale.items), { transaction: t });
};

const seedInventories = async ({ t, own }: Context, company_id: string, { products }: Catalog) => {
  const units = await FlexParam.findAll({ where: { type_param: UNIT_TYPE_PARAM }, transaction: t });
  const unitId = (name: string) => units.find((unit) => unit.value_param === name)?.id;

  const rows = INVENTORIES.flatMap(({ unit, used_by, ...inventory }) => {
    const [unit_id, used_unit_id] = [unitId(unit), unitId(used_by.unit)];
    const product = products.find(({ name }) => name === used_by.product);
    if (!unit_id || !used_unit_id || !product) return [];
    const id = randomUUID();
    return [{
      inventory: { ...inventory, ...own, id, unit_id, company_id },
      item: { ...own, inventory_id: id, product_id: product.id, quantity: used_by.quantity, unit_id: used_unit_id },
    }];
  });
  await Inventory.bulkCreate(rows.map((row) => row.inventory), { transaction: t });
  await InventoryItem.bulkCreate(rows.map((row) => row.item), { transaction: t });
};

const seedPurchases = async ({ t, now, own }: Context, company_id: string, branchNo: number) => {
  const rows = PURCHASES.map(({ days_ago, items, ...purchase }, index) => {
    const id = randomUUID();
    const total = items.reduce((sum, item) => sum + item.quantity * item.unit_price, 0);
    return {
      purchase: {
        ...purchase,
        ...own,
        id,
        company_id,
        purchase_number: `CONTOH/${branchNo}/${String(index + 1).padStart(4, '0')}`,
        purchase_date: wibDate(new Date(now - days_ago * DAY_MS)),
        total_amount: String(total),
        status: 'Selesai' as const,
      },
      items: items.map(({ quantity, unit_price, ...item }) => ({
        ...item,
        ...own,
        purchase_id: id,
        company_id,
        quantity: String(quantity),
        unit_price: String(unit_price),
        subtotal: String(quantity * unit_price),
      })),
    };
  });
  await Purchase.bulkCreate(rows.map((row) => row.purchase), { transaction: t });
  await PurchaseItem.bulkCreate(rows.flatMap((row) => row.items), { transaction: t });
};

const seedEmployees = async ({ t, own }: Context, branchIds: string[]) => {
  const employees = await Karyawan.bulkCreate(
    EMPLOYEES.map((employee, index) => ({
      ...employee,
      ...own,
      // tanpa akun login
      user_id: null,
      branch_id: branchIds[index % branchIds.length]!,
      employee_id: `CONTOH-${index + 1}`,
      active: true,
    })),
    { transaction: t }
  );
  await KaryawanBranch.bulkCreate(
    employees.map((employee) => ({ ...own, karyawan_id: employee.id, company_id: employee.branch_id })),
    { transaction: t }
  );
};

export const seedSandbox = async (sandbox_id: string, t: Transaction): Promise<void> => {
  const context: Context = {
    t,
    now: Date.now(),
    own: { owner_id: sandbox_id, user_id: sandbox_id, created_by: CREATED_BY, updated_by: CREATED_BY },
  };
  const branchIds = await seedBranches(context);
  const methods = await seedPaymentMethods(context);
  for (const [index, company_id] of branchIds.entries()) {
    const catalog = await seedCatalog(context, company_id, index + 1);
    await seedSales(context, company_id, catalog, methods);
    await seedInventories(context, company_id, catalog);
    await seedPurchases(context, company_id, index + 1);
  }
  await seedEmployees(context, branchIds);
};
