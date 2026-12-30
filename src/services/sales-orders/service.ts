import { Op, type Transaction, type WhereOptions } from 'sequelize';
import sequelize from '../../databases';
import { ConflictError, NotFoundError } from '../../utils/app-error';
import type { JwtPayload } from '../../utils/jwt';
import { assertUuid } from '../../utils/quantity';
import { assertBranchAccess, branchScope, resolveOwnerId } from '../access/service';
import { signerName } from '../delivery-orders/lock';
import { toCustomerReturns } from '../return-orders/customer-view';
import type SalesOrderItem from '../sales-order-items/model';
import { assertWithinCredit } from '../customer-credits/service';
import { describeHolds } from '../customer-credits/hold';
import { attachShares, pickWaitingShares, takeDiscount } from '../bonus-shares/order';
import { describeOrderCredits } from '../credit-notes/billed';
import { useBalances } from '../credit-notes/order';
import { findOrderShares } from '../bonus-shares/repository';
import { createAdminOrder, createShopOrders } from './create';
import { buildInvoice, resendOrderInvoice, sendOrderInvoice } from './delivery';
import type SalesOrder from './model';
import { payableTotal, summarizeBill } from './bill';
import type { SalesOrderAttributes, SalesOrderStatus } from './model';
import { toCustomerDeliveries } from '../delivery-orders/customer-view';
import { findAllSalesOrders, findBuyerSuppliers, findSalesOrders, lockSalesOrder, searchCondition, updateSalesOrder } from './repository';
import type BonusShare from '../bonus-shares/model';
import type TradePromoUsage from '../trade-promo-usages/model';
import { findOrderUsages } from '../trade-promo-usages/repository';
import { withStock } from './stock';
import type { ConfirmSalesOrderInput, CreateAdminSalesOrderInput, CreateSalesOrderInput, SalesOrderListQuery } from './types';
import { parseOrderTerms, parseReason, parseStage } from './validation';

const NOT_FOUND = 'Pesanan tidak ditemukan';

/** Yang dilihat pembeli: tanpa id pemilik dan email karyawan supplier */
const toBuyerOrder = (order: SalesOrder) => {
  const { owner_id: _owner, created_by: _created, updated_by: _updated, buyer_id: _buyer, invoice_error: _error, check_code: _code, confirmed_by: _confirmer, refunded_by: _refunder, due_history: _history, last_reminded_on: _reminded, ship_override_at: _shipAt, ship_override_by: _shipBy, ship_override_reason: _shipReason, written_off_at: _offAt, written_off_by: _offBy, written_off_reason: _offReason, ...rest } = order.toJSON();
  return {
    ...rest,
    bill: summarizeBill(order),
    deliveries: toCustomerDeliveries(order.deliveries),
    returns: toCustomerReturns(order.returns),
    transfers: order.transfers.map(({ id, amount, created_at }) => ({ id, amount, created_at })),
  };
};

export const createSalesOrdersService = async (input: CreateSalesOrderInput | undefined, requester: JwtPayload) =>
  (await findSalesOrders({ id: await createShopOrders(input, requester) })).map(toBuyerOrder);

export const getBuyerOrdersService = async (requester: JwtPayload, { status }: SalesOrderListQuery, page: number, limit: number) => {
  const { rows, count } = await findAllSalesOrders({ buyer_id: requester.user_id }, parseStage(status), page, limit);
  return { rows: rows.map(toBuyerOrder), count };
};

export const getBuyerOrderService = async (id: string, requester: JwtPayload) => {
  const [order] = await findSalesOrders({ id: assertUuid(id, 'id', 'Pesanan'), buyer_id: requester.user_id });
  if (!order) throw new NotFoundError(NOT_FOUND);
  return toBuyerOrder(order);
};

export const getBuyerSuppliersService = (requester: JwtPayload) => findBuyerSuppliers(requester.user_id);

export const getSalesOrdersService = async (requester: JwtPayload, { status, company_id, search }: SalesOrderListQuery, page: number, limit: number) => {
  const stage = parseStage(status);
  return sequelize.transaction(async (t) => {
    const conditions: WhereOptions[] = [await branchScope(requester, await resolveOwnerId(requester, t), company_id, t)];
    if (search?.trim()) conditions.push(searchCondition(search.trim()));
    const { rows, count } = await findAllSalesOrders({ [Op.and]: conditions }, stage, page, limit, t);
    return { rows: await toSellerView(rows, t), count };
  });
};

/** Hanya untuk penjual: siapa yang menanggung potongannya, dan sudah diklaim atau belum */
const toOrderPromo = (usage: TradePromoUsage | undefined) => {
  if (!usage) return null;
  const { promo, given_amount, covered_amount, given_quantity, covered_quantity, debit_note_id } = usage;
  const { id, promo_no, name, form, funded_by, supplier_name } = promo;
  return { id, promo_no, name, form, funded_by, supplier_name, given_amount, covered_amount, given_quantity, covered_quantity, debit_note_id };
};

/** Hanya untuk penjual: customer tidak melihat nomor PO dan asal bonusnya */
const toOrderBonus = ({ id, item, quantity, amount, purchase_order: { po_no } }: BonusShare) => ({ id, name: item?.name ?? null, unit: item?.unit ?? null, quantity, amount, po_no });

/** Lengkap untuk layar penjual: stok, tagihan, dan tagihan telat yang menahan DO-nya */
const toSellerView = async (orders: SalesOrder[], t: Transaction) => {
  const holds = await describeHolds(orders, t);
  const usages = new Map((await findOrderUsages(orders.map(({ id }) => id), t)).map((usage) => [usage.sales_order_id, usage]));
  const shares = await findOrderShares(orders.map(({ id }) => id), t);
  const creditsOf = await describeOrderCredits(orders.map(({ id }) => id), t);
  return (await withStock(orders, t)).map((row, i) => ({ ...row, ...creditsOf(orders[i]!.id), bonus_shares: shares.filter(({ sales_order_id }) => sales_order_id === orders[i]!.id).map(toOrderBonus), promo: toOrderPromo(usages.get(orders[i]!.id)), bill: summarizeBill(orders[i]!), hold: holds.get(orders[i]!.id) ?? null }));
};

export const readOwnOrder = async (id: string, requester: JwtPayload, t: Transaction): Promise<SalesOrder> => {
  const owner_id = await resolveOwnerId(requester, t);
  const [order] = await findSalesOrders({ id: assertUuid(id, 'id', 'Pesanan'), owner_id }, t);
  if (!order) throw new NotFoundError(NOT_FOUND);
  await assertBranchAccess(requester, order.company_id, t, NOT_FOUND);
  return order;
};

export const getSalesOrderService = (id: string, requester: JwtPayload) =>
  sequelize.transaction(async (t) => (await toSellerView([await readOwnOrder(id, requester, t)], t))[0]!);

/** Dikunci dulu baru dibaca, supaya DP atau return yang baru saja masuk ikut terbaca */
export const lockFullOrder = async (id: string, requester: JwtPayload, t: Transaction): Promise<SalesOrder> => {
  await readOwnOrder(id, requester, t);
  await lockSalesOrder(id, t);
  return readOwnOrder(id, requester, t);
};

const STATUS_LABELS: Record<SalesOrderStatus, string> = {
  waiting: 'belum diterima',
  confirmed: 'sudah diterima dan menunggu pembayaran',
  paid: 'sudah bisa dikerjakan',
  sent: 'sudah dikirim',
  rejected: 'sudah ditolak',
  cancelled: 'sudah dibatalkan',
};

export const describeStatus = ({ status, paid_at }: Pick<SalesOrder, 'status' | 'paid_at'>): string => (paid_at && status === 'paid' ? 'sudah lunas' : STATUS_LABELS[status]);

export const assertMovable = (status: SalesOrderStatus, from: SalesOrderStatus): void => {
  if (status !== from) throw new ConflictError(`Pesanan ini ${STATUS_LABELS[status]}`);
};

/** Hanya dari status sebelumnya, supaya dua karyawan tidak menjawabnya berbeda */
const moveOrder = (id: string, from: SalesOrderStatus, change: (t: Transaction) => Partial<SalesOrderAttributes> | Promise<Partial<SalesOrderAttributes>>, requester: JwtPayload) =>
  sequelize.transaction(async (t) => {
    await readOwnOrder(id, requester, t);
    assertMovable((await lockSalesOrder(id, t))!.status, from);
    await updateSalesOrder(id, { ...(await change(t)), updated_by: requester.email }, t);
  });

/** Tanpa akun dan langsung ditagih; invoice berisi link bayarnya dikirim ke WhatsApp customer */
export const createAdminSalesOrderService = async (input: CreateAdminSalesOrderInput | undefined, requester: JwtPayload) => {
  const id = await createAdminOrder(input, requester);
  await sendOrderInvoice(id);
  return getSalesOrderService(id, requester);
};

/** Syarat bayarnya ditentukan di sini, karena pembeli memesan tanpa menyebutnya */
export const confirmSalesOrderService = async (id: string, input: ConfirmSalesOrderInput | undefined, requester: JwtPayload) => {
  await sequelize.transaction(async (t) => {
    const order = await lockFullOrder(id, requester, t);
    assertMovable(order.status, 'waiting');
    const { owner_id, company_id, contact_phone } = order;
    const buyer = { owner_id, company_id, customer_phone: contact_phone };
    const shares = await pickWaitingShares(input?.bonus_share_ids, buyer, t);
    const discounted = takeDiscount(payableTotal(order), shares);
    // promo dan potongan dari PO dulu, lalu saldo credit note memotong sisanya
    const balance = await useBalances(input?.credit_note_ids, buyer, discounted.total, t);
    const terms = parseOrderTerms(balance.isFree ? { payment_term: 'full' } : input, balance.total);
    await assertWithinCredit(order, terms, balance.total, t);
    const bill = { total: balance.total, discount_amount: discounted.discount_amount, balance_amount: balance.balance_amount };
    await updateSalesOrder(id, { status: 'confirmed', confirmed_at: new Date(), confirmed_by: await signerName(requester, t), ...bill, ...terms, updated_by: requester.email }, t);
    await attachShares(id, shares, owner_id, t);
    await balance.save(id, requester.email);
  });
  await sendOrderInvoice(id);
  return getSalesOrderService(id, requester);
};

type ReasonInput = { reason?: unknown } | undefined;

export const rejectSalesOrderService = async (id: string, input: ReasonInput, requester: JwtPayload) => {
  const reject_reason = parseReason(input?.reason);
  await moveOrder(id, 'waiting', () => ({ status: 'rejected', rejected_at: new Date(), reject_reason }), requester);
  return getSalesOrderService(id, requester);
};

/** Yang ditolak atau batal tidak punya invoice lagi, supaya tidak ada yang membayar atau memakainya */
export const assertHasInvoice = ({ status }: Pick<SalesOrder, 'status'>): void => {
  if (!['confirmed', 'paid', 'sent'].includes(status)) throw new ConflictError(`Pesanan ini ${STATUS_LABELS[status]}, jadi tidak punya invoice`);
};

export const getInvoiceFileService = async (id: string, requester: JwtPayload) => {
  const order = await sequelize.transaction((t) => readOwnOrder(id, requester, t));
  assertHasInvoice(order);
  return buildInvoice(order as SalesOrder & { items: SalesOrderItem[] });
};

export const resendInvoiceService = async (id: string, requester: JwtPayload) => {
  assertHasInvoice(await getSalesOrderService(id, requester));
  await resendOrderInvoice(id);
  return getSalesOrderService(id, requester);
};
