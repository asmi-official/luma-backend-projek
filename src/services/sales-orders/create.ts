import { randomUUID } from 'node:crypto';
import type { Transaction } from 'sequelize';
import sequelize from '../../databases';
import { ConflictError, TooManyRequestsError } from '../../utils/app-error';
import type { JwtPayload } from '../../utils/jwt';
import { hitRateLimit } from '../../utils/rate-limit';
import { resolveBranch, resolveCompanyCode, resolveOwnerId } from '../access/service';
import { attachShares, pickWaitingShares, takeDiscount } from '../bonus-shares/order';
import { useBalances } from '../credit-notes/order';
import { findBulkSellers } from '../company/business-type';
import { assertWithinCredit } from '../customer-credits/service';
import { signerName } from '../delivery-orders/lock';
import { generateSerialNumbers } from '../naming-series/service';
import { notifySalesOrders } from '../notifications/events';
import { findShop } from '../shops/service';
import { applyShopPromos } from '../trade-promos/shop';
import { applyOrderPromo } from '../trade-promos/use';
import { OWNER_ROLE } from '../users/model';
import { readOrderLines, sumLines, type OrderLine } from './lines';
import { bulkCreateSalesOrders } from './repository';
import type { SalesOrderCreationAttributes } from './model';
import type { CreateAdminSalesOrderInput, CreateSalesOrderInput } from './types';
import { parseAdminSalesOrder, parseOrderTerms, parseSalesOrder } from './validation';

const ORDERS_PER_MINUTE = 5;
const MAX_TOTAL = 1e12; // batas aman NUMERIC(14,2) di transactions

const assertSameTotal = (lines: OrderLine[], seen: number | undefined): void => {
  const total = sumLines(lines);
  if (total !== seen) throw new ConflictError('Harga baru saja berubah. Muat ulang toko lalu periksa totalnya.');
  if (total >= MAX_TOTAL) throw new ConflictError('Total pesanan terlalu besar');
};

type OrderBase = Omit<SalesOrderCreationAttributes, 'so_no' | 'total' | 'company_id'>;

/** Satu SO untuk tiap cabang yang produknya dipesan */
const saveOrders = async (base: OrderBase, branch_ids: string[], lines: OrderLine[], t: Transaction) => {
  const { owner_id } = base;
  const ordered = branch_ids.filter((branch_id) => lines.some(({ company_id }) => company_id === branch_id));
  const company_code = await resolveCompanyCode({ user_id: owner_id, role: OWNER_ROLE }, t);
  const key = { type_naming_series: 'SALES_ORDER' as const, owner_id, prefix: 'SO', year: new Date().getFullYear(), company_code };
  const numbers = await generateSerialNumbers(key, ordered.length, t);

  const orders = ordered.map((company_id, index) => {
    const total = sumLines(lines.filter((line) => line.company_id === company_id)) - Number(base.discount_amount ?? 0) - Number(base.balance_amount ?? 0);
    return { ...base, id: randomUUID(), so_no: numbers[index]!, total, company_id };
  });
  const orderIds = new Map(orders.map((order) => [order.company_id, order.id]));
  const items = lines.map(({ company_id, subtotal: _subtotal, ...line }) => ({ ...line, sales_order_id: orderIds.get(company_id)!, owner_id }));
  await bulkCreateSalesOrders(orders, items, t);
  return orders;
};

/** Pesanan dari keranjang toko online; balasannya id SO yang dibuat */
export const createShopOrders = async (input: CreateSalesOrderInput | undefined, requester: JwtPayload): Promise<string[]> => {
  const { shop_id, amounts, buyer } = parseSalesOrder(input);
  const wait = hitRateLimit(`sales-order:${requester.user_id}`, ORDERS_PER_MINUTE);
  if (wait > 0) throw new TooManyRequestsError(`Terlalu banyak pesanan. Coba lagi dalam ${wait} detik.`, wait);

  return sequelize.transaction(async (t) => {
    const { owner_id, branches } = await findShop(shop_id, t);
    const branch_ids = branches.map(({ id }) => id);
    const { lines, save } = await applyShopPromos(branch_ids, owner_id, await readOrderLines(amounts, branch_ids, t), t);
    assertSameTotal(lines, input?.total);
    const author = { created_by: requester.email, updated_by: requester.email };
    const orders = await saveOrders({ ...buyer, ...author, buyer_id: requester.user_id, owner_id }, branch_ids, lines, t);
    await save(orders);
    await notifySalesOrders(orders, t);
    return orders.map(({ id }) => id);
  });
};

/** SO yang diketik admin tidak perlu dijawab lagi, jadi langsung menunggu pembayaran */
export const createAdminOrder = async (input: CreateAdminSalesOrderInput | undefined, requester: JwtPayload): Promise<string> => {
  const { amounts, buyer } = parseAdminSalesOrder(input);
  return sequelize.transaction(async (t) => {
    const owner_id = await resolveOwnerId(requester, t);
    const branch = await resolveBranch(requester, owner_id, input?.company_id, t);
    if ((await findBulkSellers([branch], t)).length === 0) throw new ConflictError('Cabang ini belum menerima Sales Order. Ubah Jenis Usaha-nya di menu Cabang.');

    const { lines, save } = await applyOrderPromo(input ?? {}, { owner_id, company_id: branch.id, contact_phone: buyer.contact_phone }, await readOrderLines(amounts, [branch.id], t), requester, t);
    assertSameTotal(lines, input?.total);
    const shares = await pickWaitingShares(input?.bonus_share_ids, { owner_id, company_id: branch.id, customer_phone: buyer.contact_phone }, t);
    const discounted = takeDiscount(Math.round(sumLines(lines)), shares);
    const balance = await useBalances(input?.credit_note_ids, { owner_id, company_id: branch.id, customer_phone: buyer.contact_phone }, discounted.total, t);
    const terms = parseOrderTerms(balance.isFree ? { payment_term: 'full' } : input, balance.total);
    await assertWithinCredit({ owner_id, contact_phone: buyer.contact_phone }, terms, balance.total, t);
    const author = { created_by: requester.email, updated_by: requester.email };
    const money = { discount_amount: discounted.discount_amount, balance_amount: balance.balance_amount };
    const base = { ...buyer, ...author, ...terms, ...money, buyer_id: null, owner_id, status: 'confirmed' as const, confirmed_at: new Date(), confirmed_by: await signerName(requester, t) };
    const [order] = await saveOrders(base, [branch.id], lines, t);
    await save(order!.id, t);
    await attachShares(order!.id, shares, owner_id, t);
    await balance.save(order!.id, requester.email);
    return order!.id;
  });
};
