import { randomUUID } from 'node:crypto';
import { Op, type Transaction, type WhereOptions } from 'sequelize';
import sequelize from '../../databases';
import { ConflictError, NotFoundError, TooManyRequestsError } from '../../utils/app-error';
import type { JwtPayload } from '../../utils/jwt';
import { assertUuid } from '../../utils/quantity';
import { hitRateLimit } from '../../utils/rate-limit';
import { assertBranchAccess, branchScope, resolveCompanyCode, resolveOwnerId } from '../access/service';
import { generateSerialNumbers } from '../naming-series/service';
import { notifySalesOrders } from '../notifications/events';
import type Product from '../products/model';
import { findBulkProducts } from '../products/repository';
import { findShop } from '../shops/service';
import { OWNER_ROLE } from '../users/model';
import type SalesOrder from './model';
import {
  bulkCreateSalesOrders,
  findAllSalesOrders,
  findBuyerSuppliers,
  findSalesOrders,
  lockSalesOrder,
  searchCondition,
  updateSalesOrder,
} from './repository';
import type { CreateSalesOrderInput, SalesOrderListQuery } from './types';
import { parseRejectReason, parseSalesOrder, parseStatus } from './validation';

const NOT_FOUND = 'Pesanan tidak ditemukan';
const ORDERS_PER_MINUTE = 5;
const MAX_TOTAL = 1e15; // batas aman NUMERIC(18,2)

/** Harga, minimal order, dan satuan dibaca dari server; dari pembeli hanya produk dan jumlahnya */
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

/** Satu keranjang menjadi satu SO per cabang */
export const createSalesOrdersService = async (input: CreateSalesOrderInput | undefined, requester: JwtPayload) => {
  const { shop_id, quantities, buyer } = parseSalesOrder(input);
  const wait = hitRateLimit(`sales-order:${requester.user_id}`, ORDERS_PER_MINUTE);
  if (wait > 0) throw new TooManyRequestsError(`Terlalu banyak pesanan. Coba lagi dalam ${wait} detik.`, wait);

  return sequelize.transaction(async (t) => {
    const { owner_id, branches } = await findShop(shop_id, t);
    const products = await readProducts(quantities, branches.map(({ id }) => id), t);
    const total = sumTotal(products, quantities);
    if (total !== input?.total) throw new ConflictError('Harga baru saja berubah. Muat ulang toko lalu periksa totalnya.');
    if (total >= MAX_TOTAL) throw new ConflictError('Total pesanan terlalu besar');

    const ordered = branches.filter(({ id }) => products.some(({ company_id }) => company_id === id));
    const company_code = await resolveCompanyCode({ user_id: owner_id, role: OWNER_ROLE }, t);
    const key = { type_naming_series: 'SALES_ORDER' as const, owner_id, prefix: 'SO', year: new Date().getFullYear(), company_code };
    const numbers = await generateSerialNumbers(key, ordered.length, t);

    const orders = ordered.map((branch, index) => {
      const own = products.filter(({ company_id }) => company_id === branch.id);
      const author = { created_by: requester.email, updated_by: requester.email };
      return {
        order: { id: randomUUID(), so_no: numbers[index]!, buyer_id: requester.user_id, ...buyer, total: sumTotal(own, quantities), company_id: branch.id, owner_id, ...author },
        products: own,
      };
    });
    const items = orders.flatMap(({ order, products: own }) =>
      own.map(({ id, name, unit, bulk_price, lead_time_days }) => ({
        sales_order_id: order.id, product_id: id, product_name: name, unit, quantity: quantities.get(id)!, price: bulk_price!, lead_time_days, owner_id,
      }))
    );
    await bulkCreateSalesOrders(orders.map(({ order }) => order), items, t);
    await notifySalesOrders(orders.map(({ order }) => order), t);
    return (await findSalesOrders({ id: orders.map(({ order }) => order.id) }, t)).map(toBuyerOrder);
  });
};

/** Yang dilihat pembeli: tanpa id pemilik dan email karyawan supplier */
const toBuyerOrder = (order: SalesOrder) => {
  const { owner_id: _owner, created_by: _created, updated_by: _updated, buyer_id: _buyer, ...rest } = order.toJSON();
  return rest;
};

export const getBuyerOrdersService = async (requester: JwtPayload, { status }: SalesOrderListQuery, page: number, limit: number) => {
  const state = parseStatus(status);
  const { rows, count } = await findAllSalesOrders({ buyer_id: requester.user_id, ...(state && { status: state }) }, page, limit);
  return { rows: rows.map(toBuyerOrder), count };
};

export const getBuyerOrderService = async (id: string, requester: JwtPayload) => {
  const [order] = await findSalesOrders({ id: assertUuid(id, 'id', 'Pesanan'), buyer_id: requester.user_id });
  if (!order) throw new NotFoundError(NOT_FOUND);
  return toBuyerOrder(order);
};

export const getBuyerSuppliersService = (requester: JwtPayload) => findBuyerSuppliers(requester.user_id);

export const getSalesOrdersService = async (requester: JwtPayload, { status, company_id, search }: SalesOrderListQuery, page: number, limit: number) => {
  const state = parseStatus(status);
  return sequelize.transaction(async (t) => {
    const conditions: WhereOptions[] = [await branchScope(requester, await resolveOwnerId(requester, t), company_id, t)];
    if (state) conditions.push({ status: state });
    if (search?.trim()) conditions.push(searchCondition(search.trim()));
    return findAllSalesOrders({ [Op.and]: conditions }, page, limit, t);
  });
};

const readOwnOrder = async (id: string, requester: JwtPayload, t: Transaction): Promise<SalesOrder> => {
  const owner_id = await resolveOwnerId(requester, t);
  const [order] = await findSalesOrders({ id: assertUuid(id, 'id', 'Pesanan'), owner_id }, t);
  if (!order) throw new NotFoundError(NOT_FOUND);
  await assertBranchAccess(requester, order.company_id, t, NOT_FOUND);
  return order;
};

export const getSalesOrderService = (id: string, requester: JwtPayload) => sequelize.transaction((t) => readOwnOrder(id, requester, t));

type Answer = { status: 'confirmed'; confirmed_at: Date } | { status: 'rejected'; rejected_at: Date; reject_reason: string };

/** Hanya SO yang masih menunggu, supaya dua karyawan tidak menjawabnya berbeda */
const answerOrder = (id: string, answer: Answer, requester: JwtPayload) =>
  sequelize.transaction(async (t) => {
    await readOwnOrder(id, requester, t);
    const order = (await lockSalesOrder(id, t))!;
    if (order.status !== 'waiting') throw new ConflictError(`Pesanan ini sudah ${order.status === 'confirmed' ? 'diterima' : 'ditolak'}`);
    await updateSalesOrder(id, { ...answer, updated_by: requester.email }, t);
    return readOwnOrder(id, requester, t);
  });

export const confirmSalesOrderService = (id: string, requester: JwtPayload) =>
  answerOrder(id, { status: 'confirmed', confirmed_at: new Date() }, requester);

export const rejectSalesOrderService = async (id: string, input: { reason?: unknown } | undefined, requester: JwtPayload) =>
  answerOrder(id, { status: 'rejected', rejected_at: new Date(), reject_reason: parseRejectReason(input?.reason) }, requester);
