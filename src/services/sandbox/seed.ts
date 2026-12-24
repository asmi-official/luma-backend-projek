import { randomUUID } from 'node:crypto';
import type { Transaction } from 'sequelize';
import { SIMULATED_SERVER_KEY } from '../../clients/midtrans-simulator';
import { encrypt } from '../../utils/encryption';
import { wibDate } from '../../utils/time';
import FlexParam, { TRANSACTION_SOURCE_TYPE_PARAM } from '../flex-params/model';
import { findFlexParamIdsByName } from '../flex-params/repository';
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
import PurchaseItem from '../purchase-items/model';
import Purchase from '../purchases/model';
import TransactionItem from '../transaction-items/model';
import SalesTransaction from '../transactions/model';
import { getPromoPrice, getTotals } from '../transactions/pricing';
import { copyBusiness } from './replica';
import { createSampleBusiness } from './sample';
import type { EmployeeSeed, SeedContext, SeededBranch } from './types';

const CREATED_BY = 'Data uji coba';
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const SALES_PER_BRANCH = 30;
const PRODUCTS_PER_PURCHASE = 3;

/** Selain Tunai lewat gateway dengan kunci simulasi, jadi tidak pernah sampai ke Midtrans */
const seedPaymentMethods = async ({ t, own }: SeedContext, allowed: string[] | null): Promise<string[]> => {
  const gateway = await PaymentGateway.create(
    {
      ...own,
      provider: 'MIDTRANS',
      // bukan 'sandbox': pembayaran tes tidak memotong stok dan tidak masuk Dashboard, padahal itu yang mau dicoba developer
      environment: 'production',
      is_active: true,
      merchant_id: 'SANDBOX',
      client_key: 'SANDBOX',
      server_key: encrypt(SIMULATED_SERVER_KEY),
      is_connected: true,
    },
    { transaction: t }
  );
  const params = await FlexParam.findAll({ where: { type_param: PAYMENT_METHOD_TYPE_PARAM }, order: [['created_at', 'ASC']], transaction: t });
  const methods = [CASH_VALUE_PARAM, QRIS_VALUE_PARAM, VA_VALUE_PARAM, EWALLET_VALUE_PARAM].flatMap((method) => {
    const names = getPaymentMethodNames(method);
    const param = params.find(({ id, value_param }) => (!allowed || allowed.includes(id)) && names.includes(value_param.trim().toUpperCase()));
    return param ? [{ key_payment_param_id: param.id, payment_gateway_id: method === CASH_VALUE_PARAM ? null : gateway.id }] : [];
  });
  await PaymentMethod.bulkCreate(methods.map((method) => ({ ...method, ...own, active: true })), { transaction: t });
  return methods.map((method) => method.key_payment_param_id);
};

/** Penjualan karangan dua minggu terakhir, supaya daftar transaksi dan Dashboard langsung ada isinya */
const buildSales = ({ now, own }: SeedContext, { id: company_id, tax_rate, products, promos }: SeededBranch, source_id: string, methodIds: string[]) => {
  const sellable = products.filter((product) => product.active);
  if (sellable.length === 0) return [];
  const promoById = new Map(promos.filter((promo) => promo.status === 'Aktif').map((promo) => [promo.id, promo]));

  return Array.from({ length: SALES_PER_BRANCH }, (_, index) => {
    const id = randomUUID();
    const paid_at = new Date(now - (index * 11 + 1) * HOUR_MS);
    const picked = new Set([sellable[index % sellable.length]!, sellable[(index * 3 + 1) % sellable.length]!]);
    const items = [...picked].map((product, position) => {
      const normal_price = Number(product.sell_price);
      const price = getPromoPrice(product, promoById.get(product.promo_id ?? ''));
      return {
        transaction_id: id,
        product_id: product.id,
        product_name: product.name,
        quantity: ((index + position) % 3) + 1,
        normal_price,
        price,
        cost_price: Number(product.cost_price),
        promo_id: price < normal_price ? product.promo_id : null,
        owner_id: own.owner_id,
      };
    });
    const transaction = {
      ...own,
      ...getTotals(items, tax_rate),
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
};

const seedSales = async (context: SeedContext, branches: SeededBranch[], methodIds: string[]): Promise<void> => {
  const { t } = context;
  const [source_id] = await findFlexParamIdsByName(TRANSACTION_SOURCE_TYPE_PARAM, ['LUMA'], t);
  if (!source_id || methodIds.length === 0) return;

  const sales = branches.flatMap((branch) => buildSales(context, branch, source_id, methodIds));
  await SalesTransaction.bulkCreate(sales.map((sale) => sale.transaction), { transaction: t });
  await TransactionItem.bulkCreate(sales.flatMap((sale) => sale.items), { transaction: t });
};

/** Satu belanja karangan per cabang, dengan harga modal contoh dari produknya */
const seedPurchases = async ({ t, now, own }: SeedContext, branches: SeededBranch[]): Promise<void> => {
  const purchases = branches.filter(({ products }) => products.length > 0).map(({ id: company_id, products }, index) => {
    const id = randomUUID();
    const items = products.slice(0, PRODUCTS_PER_PURCHASE).map(({ id: product_id, name, unit, cost_price }) => ({
      ...own,
      purchase_id: id,
      company_id,
      product_id,
      item_name: name,
      quantity: '10',
      unit,
      unit_price: String(cost_price),
      subtotal: String(10 * Number(cost_price)),
    }));
    const purchase = {
      ...own,
      id,
      company_id,
      purchase_number: `CONTOH/${String(index + 1).padStart(4, '0')}`,
      purchase_date: wibDate(new Date(now - 3 * DAY_MS)),
      supplier_name: 'Pemasok Contoh',
      total_amount: String(items.reduce((sum, item) => sum + Number(item.subtotal), 0)),
      status: 'Selesai' as const,
    };
    return { purchase, items };
  });
  await Purchase.bulkCreate(purchases.map((row) => row.purchase), { transaction: t });
  await PurchaseItem.bulkCreate(purchases.flatMap((row) => row.items), { transaction: t });
};

/** Nama, email, dan nomor HP karangan, dan tidak ada yang punya akun login */
const seedEmployees = async ({ t, own }: SeedContext, employees: EmployeeSeed[]): Promise<void> => {
  const rows = employees.map(({ role, active, branch_id, access_branch_ids }, index) => {
    const number = index + 1;
    const id = randomUUID();
    return {
      employee: {
        ...own,
        id,
        user_id: null,
        name: `Karyawan ${number}`,
        email: `karyawan${number}@example.com`,
        phone: `0812${String(number).padStart(8, '0')}`,
        employee_id: `CONTOH-${number}`,
        role,
        active,
        branch_id,
      },
      access: access_branch_ids.map((company_id) => ({ ...own, karyawan_id: id, company_id })),
    };
  });
  await Karyawan.bulkCreate(rows.map((row) => row.employee), { transaction: t });
  await KaryawanBranch.bulkCreate(rows.flatMap((row) => row.access), { transaction: t });
};

/** Mengisi usaha contoh dengan salinan sebagian usaha asli Owner, atau usaha karangan kalau usaha aslinya masih kosong */
export const seedSandbox = async (sandbox_id: string, source_owner_id: string, t: Transaction): Promise<void> => {
  const context: SeedContext = {
    t,
    now: Date.now(),
    own: { owner_id: sandbox_id, user_id: sandbox_id, created_by: CREATED_BY, updated_by: CREATED_BY },
  };
  const { branches, employees, payment_param_ids } = (await copyBusiness(context, source_owner_id)) ?? (await createSampleBusiness(context));
  const methodIds = await seedPaymentMethods(context, payment_param_ids);
  await seedSales(context, branches, methodIds);
  await seedPurchases(context, branches);
  await seedEmployees(context, employees);
};
