import { Op, OrderItem, Transaction, WhereOptions } from 'sequelize';
import sequelize from '../../databases';
import logger from '../../config/logger';
import { expireMidtransPayment, getMidtransPayment, type MidtransAccount, type MidtransPayment } from '../../clients/midtrans';
import { assertBranchAccess, branchCondition, branchScope, resolveBranch, resolveOwnerId } from '../access/service';
import { findFlexParamIdsByName } from '../flex-params/repository';
import { TRANSACTION_SOURCE_TYPE_PARAM } from '../flex-params/model';
import { findPaymentGatewayByEnvironment } from '../payment-gateway/repository';
import {
  CASH_VALUE_PARAM,
  getPaymentMethodNames,
  PAYMENT_METHOD_TYPE_PARAM,
} from '../payment-methods/service';
import { holdRefundShift } from '../cashier-shifts/repository';
import { holdOwnShift } from '../cashier-shifts/service';
import { notifyPayment, notifyRefund, notifySale } from '../notifications/events';
import { findUsedMaterials, parseIsMade } from '../material-uses/service';
import { findRefundedReturns, sumReturnRefunds } from '../return-orders/repository';
import { sendOrderInvoice } from '../sales-orders/delivery';
import { assertRefundableOutsideReturn, settleSalesOrder } from '../sales-orders/settlement';
import { sendCashierReceipt, sendPaidInvoice } from '../whatsapp/service';
import { BadRequestError, ConflictError, NotFoundError } from '../../utils/app-error';
import { assertUuid } from '../../utils/quantity';
import {
  createTransaction,
  findAllTransactions,
  findCustomerOrders,
  findPendingOrderPayments,
  findPendingTransaction,
  findPendingTransactions,
  findTransactionById,
  lockTransaction,
  markPendingTransaction,
  searchCondition,
  summarizeTransactions,
  updateTransaction,
} from './repository';
import type SalesTransaction from './model';
import { createOnlineSale, prepareSale, requirePaymentAccount, toAccount } from './sale';
import { returnSaleStock, takeSaleStock } from './stock';
import { assertEnoughCash, parseDelivered, parseItems, parseOrderState, parsePayment, parseRefundReason, parseSellable, type PaymentChoice } from './validation';
import type { CreateTransactionInput, CustomerOrderListQuery, Requester, TransactionListQuery } from './types';

const NOT_FOUND = 'Transaksi tidak ditemukan';

/** Kunci stok dan koneksi database dilepas di sini, sebelum menunggu Midtrans */
const prepareTransaction = (input: CreateTransactionInput, payment: PaymentChoice, requester: Requester) => {
  const quantities = parseItems(input.items);

  return sequelize.transaction(async (t) => {
    const owner_id = await resolveOwnerId(requester, t);
    const { id: company_id, tax_rate, business_type_id } = await resolveBranch(requester, owner_id, input.company_id, t);
    const sale = await prepareSale(
      { source: 'LUMA', method: payment.method, quantities, total: input.total },
      { id: company_id, owner_id, tax_rate, business_type_id },
      t
    );
    const { items } = sale;
    const data = {
      ...sale.data,
      shift_id: await holdOwnShift(input.shift_id, company_id, requester, t),
      user_id: requester.user_id,
      created_by: requester.email,
      updated_by: requester.email,
    };
    if (payment.method === CASH_VALUE_PARAM) {
      const { cash_received } = payment;
      assertEnoughCash(cash_received, data.total);
      const transaction = await createTransaction({ ...data, cash_received, status: 'paid', paid_at: new Date() }, items, t);
      await notifySale(transaction, await takeSaleStock(transaction, requester.email, t), t);
      return { transaction: await findTransactionById(transaction.id, t) };
    }
    return { data, items, payment, account: await requirePaymentAccount(payment, data.total, owner_id, t) };
  });
};

/** Tunai langsung lunas; metode lain disimpan pending beserta cara membayarnya dari Midtrans */
export const createTransactionService = async (input: CreateTransactionInput, requester: Requester) => {
  const draft = await prepareTransaction(input, parsePayment(input), requester);
  if ('transaction' in draft) return draft;

  const { id, reply } = await createOnlineSale(draft);
  return { transaction: await findTransactionById(id), ...reply };
};

const EXPIRED_NOTE = 'Tidak dibayar sampai batas waktunya';
const CANCELLED_NOTE = 'Dibatalkan di Kasir';

/** Balasannya transaksi yang baru saja lunas, atau null kalau tidak ada yang berubah menjadi lunas */
const recordPayment = (id: string, payment: MidtransPayment, updated_by: string): Promise<SalesTransaction | null> =>
  sequelize.transaction(async (t) => {
    const transaction = await lockTransaction(id, t);
    if (transaction?.status !== 'pending') return null;

    if (payment.status === 'closed') {
      await updateTransaction(id, { status: 'cancelled', status_note: transaction.status_note ?? EXPIRED_NOTE, payment_proof: payment.proof, updated_by }, t);
      return null;
    }
    if (transaction.sales_order_id) {
      // pesanan partai dibuat dulu sesudah lunas, jadi stok produknya tidak dipotong
      const settlement = await settleSalesOrder(transaction, payment.paid_at, updated_by, t);
      await updateTransaction(id, { ...settlement, paid_at: payment.paid_at, payment_proof: payment.proof, updated_by }, t);
      return transaction;
    }
    if (transaction.is_test) {
      await updateTransaction(id, { status: 'paid', paid_at: payment.paid_at, payment_proof: payment.proof, updated_by }, t);
      return transaction;
    }
    // uangnya sudah diterima, jadi transaksinya tetap lunas walaupun stoknya ternyata kurang
    const products = await takeSaleStock(transaction, updated_by, t);
    const short = products.filter((product) => product.is_short).map((product) => product.product_name);
    await updateTransaction(
      id,
      {
        status: 'paid',
        paid_at: payment.paid_at,
        payment_proof: payment.proof,
        status_note: short.length > 0 ? `Stok kurang saat dibayar: ${short.join(', ')}`.slice(0, 255) : null,
        updated_by,
      },
      t
    );
    await notifyPayment(transaction, short, t);
    await notifySale(transaction, products, t);
    return transaction;
  });

/** Mencatat hasil dari Midtrans. Aman dipanggil berkali-kali: hanya transaksi yang masih pending yang berubah */
const applyPayment = async (id: string, payment: MidtransPayment, updated_by: string): Promise<void> => {
  if (payment.status === 'pending') return;
  const paid = await recordPayment(id, payment, updated_by);
  // sesudah commit, supaya kunci stok tidak menunggu WhatsApp
  if (!paid) return;
  await (paid.sales_order_id ? sendOrderInvoice(paid.sales_order_id) : sendPaidInvoice(paid));
};

/** Mode asal transaksinya, karena owner bisa mengganti mode selagi pembayarannya masih ditunggu */
const getAccount = async ({ owner_id, is_test }: Pick<SalesTransaction, 'owner_id' | 'is_test'>): Promise<MidtransAccount> => {
  const gateway = await findPaymentGatewayByEnvironment(owner_id, 'MIDTRANS', is_test ? 'sandbox' : 'production');
  if (!gateway) throw new BadRequestError('Midtrans tidak terhubung, status pembayaran tidak bisa dicek');
  return toAccount(gateway);
};

const readOwnTransaction = async (id: string, requester: Requester, t: Transaction) => {
  assertUuid(id, 'id', 'Transaksi');
  const owner_id = await resolveOwnerId(requester, t);
  const transaction = await findTransactionById(id, t);
  if (!transaction || transaction.owner_id !== owner_id) throw new NotFoundError(NOT_FOUND);
  await assertBranchAccess(requester, transaction.company_id, t, NOT_FOUND);
  return transaction;
};

const findOwnTransaction = (id: string, requester: Requester) => sequelize.transaction((t) => readOwnTransaction(id, requester, t));

/** Dengan return yang mengurangi nilainya, untuk transaksi Sales Order */
export const getTransactionByIdService = (id: string, requester: Requester) =>
  sequelize.transaction(async (t) => {
    const transaction = await readOwnTransaction(id, requester, t);
    const { sales_order_id } = transaction;
    return { ...transaction.toJSON(), returns: sales_order_id ? await findRefundedReturns(sales_order_id, t) : [] };
  });

export const getTransactionMaterialsService = (id: string, requester: Requester) =>
  sequelize.transaction(async (t) => findUsedMaterials(id, (await readOwnTransaction(id, requester, t)).company_id, t));

/** Mengirim struk PDF ke WhatsApp pembeli dari nomor usahanya */
export const sendReceiptService = async (id: string, input: { phone?: unknown } | undefined, requester: Requester): Promise<void> => {
  const transaction = await findOwnTransaction(id, requester);
  if (transaction.status !== 'paid') throw new ConflictError('Struk hanya untuk transaksi lunas');
  await sendCashierReceipt(transaction, input?.phone);
};

/**
 * Membatalkan transaksi yang sudah lunas: tidak lagi dihitung sebagai penjualan.
 * Stok produk hanya kembali kalau barangnya masih bisa dijual (`is_sellable`), dan bahan produk yang dibuat saat dipesan
 * hanya kalau pesanannya belum dibuat (`is_made`).
 * Uangnya dikembalikan kasir sendiri, juga untuk QRIS; Luma tidak menarik uang dari Midtrans.
 * Untuk Sales Order hanya pembayaran gandanya; uang SO dikembalikan lewat Return.
 */
export const refundTransactionService = async (id: string, input: { reason?: unknown; is_made?: unknown; is_sellable?: unknown } | undefined, requester: Requester) => {
  const reason = parseRefundReason(input?.reason);
  const is_sellable = parseSellable(input?.is_sellable);
  return sequelize.transaction(async (t) => {
    const { items } = await readOwnTransaction(id, requester, t);
    const transaction = (await lockTransaction(id, t))!;
    if (transaction.status !== 'paid') throw new ConflictError('Hanya transaksi lunas yang bisa dibatalkan');
    if (transaction.sales_order_id) await assertRefundableOutsideReturn(transaction.sales_order_id, t);
    const is_made = !transaction.is_test && items.some(({ made_to_order }) => made_to_order) ? parseIsMade(input?.is_made) : false;
    const hasStock = !transaction.is_test && !transaction.sales_order_id && items.some(({ made_to_order }) => !made_to_order);
    const refund_shift_id = await holdRefundShift(transaction.company_id, transaction.shift_id, requester.user_id, t);
    await updateTransaction(
      id,
      { status: 'refunded', status_note: reason, refunded_at: new Date(), refunded_by: requester.user_id, refund_shift_id, refund_restocked: hasStock ? is_sellable : null, updated_by: requester.email },
      t
    );
    // pembayaran tes dan Sales Order tidak pernah memotong stok
    if (!transaction.is_test && !transaction.sales_order_id) await returnSaleStock(id, { is_made, is_sellable }, requester.email, t);
    const refunded = (await findTransactionById(id, t))!;
    if (!transaction.is_test) await notifyRefund(refunded, reason, t);
    return refunded;
  });
};

/** Pesanan dari menu QR untuk layar Order Customer. Yang belum dibayar tidak ikut, supaya tidak telanjur dibuat */
export const getCustomerOrdersService = async (
  requester: Requester,
  { order_state, company_id, search }: CustomerOrderListQuery,
  page: number,
  limit: number
) => {
  const state = parseOrderState(order_state);
  return sequelize.transaction(async (t) => {
    const scope = [await branchScope(requester, await resolveOwnerId(requester, t), company_id, t)];
    if (search?.trim()) scope.push(searchCondition(search.trim()));
    return findCustomerOrders(state, scope, page, limit, t);
  });
};

/** Menandai pesanan sudah sampai ke pelanggan; `delivered` false mengembalikannya kalau salah tekan */
export const setOrderDeliveredService = async (id: string, input: { delivered?: unknown } | undefined, requester: Requester) => {
  const delivered = parseDelivered(input?.delivered);
  return sequelize.transaction(async (t) => {
    await readOwnTransaction(id, requester, t);
    const transaction = (await lockTransaction(id, t))!;
    if (!transaction.customer_phone || transaction.sales_order_id) throw new NotFoundError('Pesanan tidak ditemukan');
    if (transaction.status !== 'paid') throw new ConflictError('Hanya pesanan lunas yang bisa ditandai');
    // dua karyawan bisa menekannya bersamaan; jam yang pertama yang dipakai
    if (delivered !== (transaction.delivered_at !== null)) {
      await updateTransaction(id, { delivered_at: delivered ? new Date() : null, updated_by: requester.email }, t);
    }
    return findTransactionById(id, t);
  });
};

type PendingPayment = Pick<SalesTransaction, 'id' | 'transaction_no' | 'owner_id' | 'is_test'>;

/** Mencocokkan satu pembayaran dengan Midtrans; `cancel_note` menutup QR, nomor VA, atau tagihannya lebih dulu */
const checkPending = async (transaction: PendingPayment, updated_by: string, cancel_note?: string): Promise<void> => {
  const { id, transaction_no } = transaction;
  const account = await getAccount(transaction);
  if (cancel_note) {
    // dicatat sebelum pembayarannya ditutup, karena callback Midtrans bisa tiba sebelum balasannya
    await markPendingTransaction(id, cancel_note);
    await expireMidtransPayment(account, transaction_no);
  }
  // pelanggan bisa saja membayar tepat sebelum ditutup, jadi statusnya selalu dibaca dari Midtrans
  await applyPayment(id, await getMidtransPayment(account, transaction_no), updated_by);
};

export const checkPaymentService = async (id: string, requester: Requester, { cancel = false } = {}) => {
  const transaction = await findOwnTransaction(id, requester);
  if (transaction.status !== 'pending') return transaction;
  await checkPending(transaction, requester.email, cancel ? CANCELLED_NOTE : undefined);
  return findOwnTransaction(id, requester);
};

/** Menutup semua pembayaran Sales Order yang masih terbuka. Yang ternyata sudah dibayar tetap menjadi lunas */
export const closeOrderPayments = async (sales_order_id: string, note: string, updated_by: string): Promise<void> => {
  for (const transaction of await findPendingOrderPayments(sales_order_id)) await checkPending(transaction, updated_by, note);
};

/**
 * Midtrans memberi tahu bahwa status pembayaran berubah. Isi callback sengaja tidak dipakai karena siapa pun bisa
 * mengirimnya; statusnya dibaca ulang dari Midtrans, jadi callback palsu tidak bisa membuat transaksi lunas.
 */
export const midtransCallbackService = async (id: string): Promise<void> => {
  assertUuid(id, 'id', 'Transaksi');
  const transaction = await findPendingTransaction(id);
  if (!transaction) return;
  const payment = await getMidtransPayment(await getAccount(transaction), transaction.transaction_no);
  await applyPayment(id, payment, 'midtrans');
};

const MINUTE_MS = 60 * 1000;
const PENDING_MAX_AGE_MS = 2 * 24 * 60 * MINUTE_MS;
const PENDING_BATCH = 200;

/** Dipakai worker: menyelesaikan pembayaran Midtrans yang layarnya sudah ditutup Kasir. Balasannya jumlah transaksi yang dicek */
export const syncPendingPaymentsService = async (): Promise<number> => {
  const now = Date.now();
  // menit pertama masih dicek oleh layar pembayaran di Kasir
  const pending = await findPendingTransactions(new Date(now - PENDING_MAX_AGE_MS), new Date(now - MINUTE_MS), PENDING_BATCH);

  // satu kelompok (owner dan modenya) memakai credential yang sama
  const groupOf = ({ owner_id, is_test }: SalesTransaction) => `${owner_id} ${is_test}`;
  const groups = new Map(pending.map((transaction) => [groupOf(transaction), transaction]));
  for (const [group, { owner_id, is_test }] of groups) {
    try {
      const account = await getAccount({ owner_id, is_test });
      for (const { id, transaction_no } of pending.filter((transaction) => groupOf(transaction) === group)) {
        try {
          await applyPayment(id, await getMidtransPayment(account, transaction_no), 'system');
        } catch (err) {
          // satu transaksi yang tidak dikenal Midtrans tidak menahan yang lain
          if (!(err instanceof NotFoundError)) throw err;
        }
      }
    } catch (err) {
      logger.warn(`[transactions] pembayaran owner ${owner_id} belum bisa dicek: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return pending.length;
};

export const getAllTransactionsService = async (
  requester: Requester,
  where: WhereOptions,
  order: OrderItem[],
  page: number,
  limit: number,
  { search, payment_method, source }: TransactionListQuery,
  t: Transaction
) => {
  // DP dan pelunasan dilihat di Sales Order-nya; di sini baru tampil sebagai satu penjualan saat lunas
  const conditions: WhereOptions[] = [await branchCondition(requester, 'company_id', t)];
  const sales: WhereOptions = { status: { [Op.ne]: 'partial' } };
  if (payment_method) {
    conditions.push({ payment_method_id: { [Op.in]: await findFlexParamIdsByName(PAYMENT_METHOD_TYPE_PARAM, getPaymentMethodNames(payment_method), t) } });
  }
  if (source) conditions.push({ source_id: { [Op.in]: await findFlexParamIdsByName(TRANSACTION_SOURCE_TYPE_PARAM, [source], t) } });
  if (search?.trim()) conditions.push(searchCondition(search.trim()));

  const { status, ...rest } = where as Record<string, unknown>;
  const owner_id = await resolveOwnerId(requester, t);
  const scope = { ...rest, owner_id, [Op.and]: [...conditions, sales] };
  const list = await findAllTransactions(status === undefined ? scope : { ...scope, status }, order, page, limit, t);
  // ringkasan mengabaikan filter status, supaya jumlah tiap status tetap terlihat
  const summary = await summarizeTransactions(scope, t);
  // return punya tanggalnya sendiri dan tidak punya metode atau asal, jadi hanya dihitung kalau daftarnya tidak disaring lagi
  const { created_at, company_id, ...others } = rest;
  const isWhole = !payment_method && !source && !search?.trim() && Object.keys(others).length === 0;
  const returnScope = { owner_id, ...(company_id !== undefined && { company_id }), ...(created_at !== undefined && { counted_at: created_at }), [Op.and]: conditions } as WhereOptions;
  return { ...list, summary: { ...summary, total_returned: isWhole ? await sumReturnRefunds(returnScope, t) : 0 } };
};
