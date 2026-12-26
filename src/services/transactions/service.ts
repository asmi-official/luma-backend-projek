import { randomBytes, randomUUID } from 'node:crypto';
import { Op, OrderItem, Transaction, WhereOptions } from 'sequelize';
import sequelize from '../../databases';
import logger from '../../config/logger';
import { expireMidtransPayment, getMidtransPayment, type MidtransAccount, type MidtransPayment } from '../../clients/midtrans';
import { assertBranchAccess, branchCondition, resolveBranch, resolveOwnerId } from '../access/service';
import { findFlexParamIdsByName } from '../flex-params/repository';
import { TRANSACTION_SOURCE_TYPE_PARAM } from '../flex-params/model';
import type PaymentGateway from '../payment-gateway/model';
import { findPaymentGatewayByEnvironment } from '../payment-gateway/repository';
import {
  CASH_VALUE_PARAM,
  getPaymentMethodNames,
  PAYMENT_METHOD_TYPE_PARAM,
  requireActivePaymentMethod,
  requireConnectedGateway,
} from '../payment-methods/service';
import { holdRefundShift } from '../cashier-shifts/repository';
import { holdOwnShift } from '../cashier-shifts/service';
import { notifyPayment, notifyRefund, notifySale } from '../notifications/events';
import { findActivePromos } from '../promos/repository';
import { BadRequestError, ConflictError, InternalServerError, NotFoundError } from '../../utils/app-error';
import { decrypt } from '../../utils/encryption';
import { getPublicBaseUrl } from '../../utils/public-url';
import { assertUuid } from '../../utils/quantity';
import { wibDate } from '../../utils/time';
import {
  createTransaction,
  findAllTransactions,
  findPendingTransaction,
  findPendingTransactions,
  findTransactionById,
  lockProducts,
  lockTransaction,
  markPendingTransaction,
  reduceProductStock,
  returnProductStock,
  searchCondition,
  summarizeTransactions,
  updateTransaction,
} from './repository';
import type SalesTransaction from './model';
import { assertPayableAmount, requestPayment } from './payment';
import { getPromoPrice, getTotals } from './pricing';
import { assertEnoughCash, parseItems, parsePayment, parseRefundReason, type PaymentChoice } from './validation';
import type { CreateTransactionInput, Requester, TransactionListQuery } from './types';

const LUMA_SOURCE = 'LUMA';
const NOT_FOUND = 'Transaksi tidak ditemukan';

// untuk QRIS nomor ini juga menjadi order_id di Midtrans, supaya owner bisa mencocokkannya dengan dashboard Midtrans
const createTransactionNo = (): string => {
  const day = wibDate(new Date()).replace(/-/g, '');
  return `TRX-${day}-${randomBytes(6).toString('hex').toUpperCase()}`;
};

/** Harga, promo, dan stok dibaca dari server; dari client hanya produk dan jumlahnya */
const prepareItems = async (quantities: Map<string, number>, owner_id: string, company_id: string, t: Transaction) => {
  const ids = [...quantities.keys()];
  const products = await lockProducts(ids, company_id, t);
  if (products.length !== ids.length) throw new NotFoundError('Ada produk yang tidak ditemukan di cabang ini');

  const problems = products.flatMap((product) => {
    if (!product.active) return [`${product.name} sedang tidak aktif`];
    if (product.stock < quantities.get(product.id)!) return [`Stok ${product.name} tersisa ${product.stock}`];
    return [];
  });
  if (problems.length > 0) throw new ConflictError(`Pembayaran dibatalkan: ${problems.join(', ')}`);

  const promoIds = [...new Set(products.flatMap((product) => product.promo_id ?? []))];
  const promos = promoIds.length > 0 ? await findActivePromos({ id: promoIds, owner_id, company_id }, t) : [];
  const promoById = new Map(promos.map((promo) => [promo.id, promo]));

  return products.map((product) => {
    const normal_price = Number(product.sell_price);
    const price = getPromoPrice(product, promoById.get(product.promo_id ?? ''));
    return {
      product_id: product.id,
      product_name: product.name,
      quantity: quantities.get(product.id)!,
      normal_price,
      price,
      cost_price: Number(product.cost_price),
      promo_id: price < normal_price ? product.promo_id : null,
    };
  });
};

const toAccount = ({ environment, server_key }: PaymentGateway): MidtransAccount => ({ environment, serverKey: decrypt(server_key) });

/** Kunci stok dan koneksi database dilepas di sini, sebelum menunggu Midtrans */
const prepareTransaction = (input: CreateTransactionInput, payment: PaymentChoice, requester: Requester) => {
  const quantities = parseItems(input.items);

  return sequelize.transaction(async (t) => {
    const owner_id = await resolveOwnerId(requester, t);
    const { id: company_id, tax_rate } = await resolveBranch(requester, owner_id, input.company_id, t);
    const paymentMethod = await requireActivePaymentMethod(owner_id, payment.method, t);
    const [source_id] = await findFlexParamIdsByName(TRANSACTION_SOURCE_TYPE_PARAM, [LUMA_SOURCE], t);
    if (!source_id) throw new InternalServerError('Master data asal transaksi belum ada, jalankan migration');

    const items = await prepareItems(quantities, owner_id, company_id, t);
    const totals = getTotals(items, Number(tax_rate));
    if (totals.total !== input.total) {
      throw new ConflictError('Harga, promo, atau pajak baru saja berubah. Periksa totalnya lalu coba lagi.');
    }

    const data = {
      transaction_no: createTransactionNo(),
      source_id,
      payment_method_id: paymentMethod.id,
      ...totals,
      shift_id: await holdOwnShift(input.shift_id, company_id, requester, t),
      company_id,
      owner_id,
      user_id: requester.user_id,
      created_by: requester.email,
      updated_by: requester.email,
    };
    if (payment.method === CASH_VALUE_PARAM) {
      const { cash_received } = payment;
      assertEnoughCash(cash_received, totals.total);
      const transaction = await createTransaction({ ...data, cash_received, status: 'paid', paid_at: new Date() }, items, t);
      await notifySale(transaction, await reduceProductStock(transaction.id, requester.email, t), t);
      return { transaction: await findTransactionById(transaction.id, t) };
    }
    assertPayableAmount(payment, totals.total);
    return { data, items, payment, account: toAccount(await requireConnectedGateway(owner_id, t)) };
  });
};

/** Tunai langsung lunas; metode lain disimpan pending beserta cara membayarnya dari Midtrans */
export const createTransactionService = async (input: CreateTransactionInput, requester: Requester) => {
  const draft = await prepareTransaction(input, parsePayment(input), requester);
  if ('transaction' in draft) return draft;

  const { data, items, payment, account } = draft;
  const id = randomUUID();
  const base = getPublicBaseUrl();
  const { proof, reply } = await requestPayment(payment, {
    account,
    transaction_no: data.transaction_no,
    total: data.total,
    callbackUrl: base && `${base}/api/transactions/${id}/midtrans-callback`,
  });

  // disimpan sebelum cara membayarnya dikirim ke client, jadi tidak ada yang bisa dibayar tanpa catatan
  const transaction = await sequelize.transaction(async (t) => {
    await createTransaction({ ...data, id, status: 'pending', payment_proof: proof, is_test: account.environment === 'sandbox' }, items, t);
    return findTransactionById(id, t);
  });
  return { transaction, ...reply };
};

const EXPIRED_NOTE = 'Tidak dibayar sampai batas waktunya';
const CANCELLED_NOTE = 'Dibatalkan di Kasir';

/** Mencatat hasil dari Midtrans. Aman dipanggil berkali-kali: hanya transaksi yang masih pending yang berubah */
const applyPayment = async (id: string, payment: MidtransPayment, updated_by: string): Promise<void> => {
  if (payment.status === 'pending') return;

  await sequelize.transaction(async (t) => {
    const transaction = await lockTransaction(id, t);
    if (transaction?.status !== 'pending') return;

    if (payment.status === 'closed') {
      await updateTransaction(id, { status: 'cancelled', status_note: transaction.status_note ?? EXPIRED_NOTE, payment_proof: payment.proof, updated_by }, t);
      return;
    }
    if (transaction.is_test) {
      await updateTransaction(id, { status: 'paid', paid_at: payment.paid_at, payment_proof: payment.proof, updated_by }, t);
      return;
    }
    // uangnya sudah diterima, jadi transaksinya tetap lunas walaupun stoknya ternyata kurang
    const products = await reduceProductStock(id, updated_by, t);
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
  });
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

export const getTransactionByIdService = findOwnTransaction;

/**
 * Membatalkan transaksi yang sudah lunas: tidak lagi dihitung sebagai penjualan dan stok produknya kembali.
 * Uangnya dikembalikan kasir sendiri, juga untuk QRIS; Luma tidak menarik uang dari Midtrans.
 */
export const refundTransactionService = async (id: string, input: { reason?: unknown } | undefined, requester: Requester) => {
  const reason = parseRefundReason(input?.reason);
  return sequelize.transaction(async (t) => {
    await readOwnTransaction(id, requester, t);
    const transaction = (await lockTransaction(id, t))!;
    if (transaction.status !== 'paid') throw new ConflictError('Hanya transaksi lunas yang bisa dibatalkan');

    const refund_shift_id = await holdRefundShift(transaction.company_id, transaction.shift_id, requester.user_id, t);
    await updateTransaction(
      id,
      { status: 'refunded', status_note: reason, refunded_at: new Date(), refunded_by: requester.user_id, refund_shift_id, updated_by: requester.email },
      t
    );
    // pembayaran tes tidak pernah memotong stok
    if (!transaction.is_test) await returnProductStock(id, requester.email, t);
    const refunded = (await findTransactionById(id, t))!;
    if (!transaction.is_test) await notifyRefund(refunded, reason, t);
    return refunded;
  });
};

/** Mencocokkan transaksi yang belum lunas dengan Midtrans; `cancel` menutup QR, nomor VA, atau tagihannya lebih dulu */
export const checkPaymentService = async (id: string, requester: Requester, { cancel = false } = {}) => {
  const transaction = await findOwnTransaction(id, requester);
  if (transaction.status !== 'pending') return transaction;

  const account = await getAccount(transaction);
  if (cancel) {
    // dicatat sebelum pembayarannya ditutup, karena callback Midtrans bisa tiba sebelum balasannya
    await markPendingTransaction(id, CANCELLED_NOTE);
    await expireMidtransPayment(account, transaction.transaction_no);
  }
  // pelanggan bisa saja membayar tepat sebelum ditutup, jadi statusnya selalu dibaca dari Midtrans
  const payment = await getMidtransPayment(account, transaction.transaction_no);
  await applyPayment(id, payment, requester.email);
  return findOwnTransaction(id, requester);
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
  const conditions: WhereOptions[] = [await branchCondition(requester, 'company_id', t)];
  if (payment_method) {
    conditions.push({ payment_method_id: { [Op.in]: await findFlexParamIdsByName(PAYMENT_METHOD_TYPE_PARAM, getPaymentMethodNames(payment_method), t) } });
  }
  if (source) conditions.push({ source_id: { [Op.in]: await findFlexParamIdsByName(TRANSACTION_SOURCE_TYPE_PARAM, [source], t) } });
  if (search?.trim()) conditions.push(searchCondition(search.trim()));

  const { status, ...rest } = where as Record<string, unknown>;
  const scope = { ...rest, owner_id: await resolveOwnerId(requester, t), [Op.and]: conditions };
  const list = await findAllTransactions(status === undefined ? scope : { ...scope, status }, order, page, limit, t);
  // ringkasan mengabaikan filter status, supaya jumlah tiap status tetap terlihat
  return { ...list, summary: await summarizeTransactions(scope, t) };
};
