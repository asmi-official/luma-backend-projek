import { randomUUID } from 'node:crypto';
import type { Transaction } from 'sequelize';
import sequelize from '../../databases';
import { ConflictError, TooManyRequestsError } from '../../utils/app-error';
import type { JwtPayload } from '../../utils/jwt';
import { hitRateLimit } from '../../utils/rate-limit';
import { resolveBranch, resolveCompanyCode, resolveOwnerId } from '../access/service';
import { findBulkSellers } from '../company/business-type';
import { assertWithinCredit } from '../customer-credits/service';
import { signerName } from '../delivery-orders/lock';
import { generateSerialNumbers } from '../naming-series/service';
import { notifySalesOrders } from '../notifications/events';
import type Product from '../products/model';
import { findBulkProducts } from '../products/repository';
import { findShop } from '../shops/service';
import { OWNER_ROLE } from '../users/model';
import { bulkCreateSalesOrders } from './repository';
import type { SalesOrderCreationAttributes } from './model';
import type { CreateAdminSalesOrderInput, CreateSalesOrderInput } from './types';
import { parseAdminSalesOrder, parseOrderTerms, parseSalesOrder } from './validation';

const ORDERS_PER_MINUTE = 5;
const MAX_TOTAL = 1e12; // batas aman NUMERIC(14,2) di transactions

/** Harga, minimal order, dan satuan dibaca dari server; dari pemesan hanya produk dan jumlahnya */
const readProducts = async (quantities: Map<string, number>, company_ids: string[], t: Transaction): Promise<Product[]> => {
  const ids = [...quantities.keys()];
  const products = await findBulkProducts(company_ids, ids, t);
  if (products.length !== ids.length) throw new ConflictError('Ada produk yang sudah tidak dijual. Muat ulang toko lalu periksa keranjangnya.');

  const short = products.filter(({ id, min_order }) => quantities.get(id)! < (min_order ?? 1));
  if (short.length > 0) {
    throw new ConflictError(`Jumlahnya kurang dari minimal order: ${short.map(({ name, min_order, unit }) => `${name} minimal ${min_order} ${unit}`).join(', ')}`);
  }
  return products;
};

const sumTotal = (products: Product[], quantities: Map<string, number>): number =>
  Math.round(products.reduce((sum, { id, bulk_price }) => sum + Number(bulk_price) * quantities.get(id)!, 0) * 100) / 100;

const assertSameTotal = (products: Product[], quantities: Map<string, number>, seen: number | undefined): void => {
  const total = sumTotal(products, quantities);
  if (total !== seen) throw new ConflictError('Harga baru saja berubah. Muat ulang toko lalu periksa totalnya.');
  if (total >= MAX_TOTAL) throw new ConflictError('Total pesanan terlalu besar');
};

type OrderBase = Omit<SalesOrderCreationAttributes, 'so_no' | 'total' | 'company_id'>;

/** Satu SO untuk tiap cabang yang produknya dipesan */
const saveOrders = async (base: OrderBase, branch_ids: string[], products: Product[], quantities: Map<string, number>, t: Transaction) => {
  const { owner_id } = base;
  const ordered = branch_ids.filter((branch_id) => products.some(({ company_id }) => company_id === branch_id));
  const company_code = await resolveCompanyCode({ user_id: owner_id, role: OWNER_ROLE }, t);
  const key = { type_naming_series: 'SALES_ORDER' as const, owner_id, prefix: 'SO', year: new Date().getFullYear(), company_code };
  const numbers = await generateSerialNumbers(key, ordered.length, t);

  const orders = ordered.map((company_id, index) => {
    const total = sumTotal(products.filter((product) => product.company_id === company_id), quantities);
    return { ...base, id: randomUUID(), so_no: numbers[index]!, total, company_id };
  });
  const orderIds = new Map(orders.map((order) => [order.company_id, order.id]));
  const items = products.map(({ id, company_id, name, unit, bulk_price, lead_time_days }) => ({
    sales_order_id: orderIds.get(company_id!)!, product_id: id, product_name: name, unit, quantity: quantities.get(id)!, price: bulk_price!, lead_time_days, owner_id,
  }));
  await bulkCreateSalesOrders(orders, items, t);
  return orders;
};

/** Pesanan dari keranjang toko online; balasannya id SO yang dibuat */
export const createShopOrders = async (input: CreateSalesOrderInput | undefined, requester: JwtPayload): Promise<string[]> => {
  const { shop_id, quantities, buyer } = parseSalesOrder(input);
  const wait = hitRateLimit(`sales-order:${requester.user_id}`, ORDERS_PER_MINUTE);
  if (wait > 0) throw new TooManyRequestsError(`Terlalu banyak pesanan. Coba lagi dalam ${wait} detik.`, wait);

  return sequelize.transaction(async (t) => {
    const { owner_id, branches } = await findShop(shop_id, t);
    const branch_ids = branches.map(({ id }) => id);
    const products = await readProducts(quantities, branch_ids, t);
    assertSameTotal(products, quantities, input?.total);
    const author = { created_by: requester.email, updated_by: requester.email };
    const orders = await saveOrders({ ...buyer, ...author, buyer_id: requester.user_id, owner_id }, branch_ids, products, quantities, t);
    await notifySalesOrders(orders, t);
    return orders.map(({ id }) => id);
  });
};

/** SO yang diketik admin tidak perlu dijawab lagi, jadi langsung menunggu pembayaran */
export const createAdminOrder = async (input: CreateAdminSalesOrderInput | undefined, requester: JwtPayload): Promise<string> => {
  const { quantities, buyer } = parseAdminSalesOrder(input);
  return sequelize.transaction(async (t) => {
    const owner_id = await resolveOwnerId(requester, t);
    const branch = await resolveBranch(requester, owner_id, input?.company_id, t);
    if ((await findBulkSellers([branch], t)).length === 0) throw new ConflictError('Cabang ini belum menerima Sales Order. Ubah Jenis Usaha-nya di menu Cabang.');

    const products = await readProducts(quantities, [branch.id], t);
    assertSameTotal(products, quantities, input?.total);
    const total = Math.round(sumTotal(products, quantities));
    const terms = parseOrderTerms(input, total);
    await assertWithinCredit({ owner_id, contact_phone: buyer.contact_phone }, terms, total, t);
    const author = { created_by: requester.email, updated_by: requester.email };
    const base = { ...buyer, ...author, ...terms, buyer_id: null, owner_id, status: 'confirmed' as const, confirmed_at: new Date(), confirmed_by: await signerName(requester, t) };
    const [order] = await saveOrders(base, [branch.id], products, quantities, t);
    return order!.id;
  });
};
