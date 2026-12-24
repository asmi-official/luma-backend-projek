import { randomBytes, randomUUID } from 'node:crypto';
import { Op, OrderItem, Transaction, WhereOptions } from 'sequelize';
import sequelize from '../../databases';
import logger from '../../config/logger';
import {
  createMidtransEwallet,
  createMidtransQris,
  createMidtransVa,
  EWALLETS,
  expireMidtransPayment,
  getMidtransPayment,
  isEwallet,
  isVaBank,
  VA_BANKS,
  type MidtransPayment,
} from '../../clients/midtrans';
import { assertBranchAccess, branchCondition, resolveBranch } from '../access/service';
import { findFlexParamIdsByName } from '../flex-params/repository';
import { TRANSACTION_SOURCE_TYPE_PARAM } from '../flex-params/model';
import { findPaymentGatewayByOwner } from '../payment-gateway/repository';
import {
  CASH_VALUE_PARAM,
  EWALLET_VALUE_PARAM,
  getPaymentMethodNames,
  PAYMENT_METHOD_TYPE_PARAM,
  QRIS_VALUE_PARAM,
  VA_VALUE_PARAM,
  requireActivePaymentMethod,
  requireConnectedGateway,
  resolveOwnerId,
} from '../payment-methods/service';
import { findActivePromos } from '../promos/repository';
import { BadRequestError, ConflictError, InternalServerError, NotFoundError } from '../../utils/app-error';
import { decrypt } from '../../utils/encryption';
import { getPublicBaseUrl } from '../../utils/public-url';
import { assertUuid } from '../../utils/quantity';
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
  searchCondition,
  summarizeTransactions,
  updateTransaction,
} from './repository';
import { getPromoPrice, getTotals } from './pricing';
import type { PaymentProof } from './model';
import type { CreateTransactionInput, Requester, TransactionListQuery } from './types';

const LUMA_SOURCE = 'LUMA';
const MAX_ITEMS = 200;
const MAX_QUANTITY = 100_000;
const NOT_FOUND = 'Transaksi tidak ditemukan';

// untuk QRIS nomor ini juga menjadi order_id di Midtrans, supaya owner bisa mencocokkannya dengan dashboard Midtrans
const createTransactionNo = (): string => {
  const day = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' }).replace(/-/g, '');
  return `TRX-${day}-${randomBytes(6).toString('hex').toUpperCase()}`;
};

const invalid = (field: string, message: string): BadRequestError => new BadRequestError('Validasi gagal', [{ field, message }]);

/** Nomor HP Indonesia dalam bentuk 08xx, seperti yang diminta OVO */
const parsePhone = (value: unknown): string => {
  const phone = typeof value === 'string' ? value.replace(/[\s-]/g, '').replace(/^\+?62/, '0') : '';
  if (!/^08\d{7,11}$/.test(phone)) throw invalid('phone', 'Nomor HP yang terdaftar di OVO wajib diisi, mis. 081234567890');
  return phone;
};

const parseItems = (items: CreateTransactionInput['items']): Map<string, number> => {
  if (!Array.isArray(items) || items.length === 0) throw invalid('items', 'Produk wajib diisi minimal 1');
  if (items.length > MAX_ITEMS) throw invalid('items', `Maksimal ${MAX_ITEMS} produk per transaksi`);

  const quantities = new Map<string, number>();
  items.forEach((item, i) => {
    const id = assertUuid(item?.product_id, `items[${i}].product_id`, 'Produk').toLowerCase();
    if (quantities.has(id)) throw invalid(`items[${i}].product_id`, 'Produk yang sama tidak boleh dua kali');
    if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > MAX_QUANTITY) {
      throw invalid(`items[${i}].quantity`, 'Jumlah harus bilangan bulat lebih dari 0');
    }
    quantities.set(id, item.quantity);
  });
  return quantities;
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

export const createTransactionService = async (input: CreateTransactionInput, requester: Requester) => {
  const method = typeof input?.payment_method === 'string' ? input.payment_method.trim().toUpperCase() : '';
  if (![CASH_VALUE_PARAM, QRIS_VALUE_PARAM, VA_VALUE_PARAM, EWALLET_VALUE_PARAM].includes(method)) {
    throw invalid('payment_method', 'Metode pembayaran harus TUNAI, QRIS, VA, atau E-WALLET');
  }
  const bank = method === VA_VALUE_PARAM ? input.bank : null;
  if (bank !== null && !isVaBank(bank)) throw invalid('bank', `Bank harus salah satu dari: ${Object.keys(VA_BANKS).join(', ')}`);
  const ewallet = method === EWALLET_VALUE_PARAM ? input.ewallet : null;
  if (ewallet !== null && !isEwallet(ewallet)) throw invalid('ewallet', `E-wallet harus salah satu dari: ${Object.keys(EWALLETS).join(', ')}`);
  const phone = ewallet === 'ovo' ? parsePhone(input.phone) : null;
  const quantities = parseItems(input.items);
  const isCash = method === CASH_VALUE_PARAM;

  const draft = await sequelize.transaction(async (t) => {
    const owner_id = await resolveOwnerId(requester, t);
    const { id: company_id } = await resolveBranch(requester, owner_id, input.company_id, t);
    const paymentMethod = await requireActivePaymentMethod(owner_id, method, t);
    const [source_id] = await findFlexParamIdsByName(TRANSACTION_SOURCE_TYPE_PARAM, [LUMA_SOURCE], t);
    if (!source_id) throw new InternalServerError('Master data asal transaksi belum ada, jalankan migration');

    const items = await prepareItems(quantities, owner_id, company_id, t);
    const totals = getTotals(items);
    if (totals.total !== input.total) {
      throw new ConflictError('Harga atau promo baru saja berubah. Periksa totalnya lalu coba lagi.');
    }

    const data = {
      transaction_no: createTransactionNo(),
      source_id,
      payment_method_id: paymentMethod.id,
      ...totals,
      company_id,
      owner_id,
      user_id: requester.user_id,
      created_by: requester.email,
      updated_by: requester.email,
    };
    if (isCash) {
      const { id } = await createTransaction({ ...data, status: 'paid', paid_at: new Date() }, items, t);
      await reduceProductStock(id, requester.email, t);
      return { transaction: await findTransactionById(id, t) };
    }
    if (totals.total < 1) throw new BadRequestError('Total Rp0 hanya bisa dibayar Tunai');
    if (bank && totals.total < VA_BANKS[bank].min) {
      throw new BadRequestError(`VA ${VA_BANKS[bank].label} minimal Rp${VA_BANKS[bank].min.toLocaleString('id-ID')}. Pilih bank atau metode lain`);
    }
    return { data, items, serverKey: decrypt((await requireConnectedGateway(owner_id, t)).server_key) };
  });
  if ('transaction' in draft) return draft;

  // kunci stok dan koneksi database sudah dilepas sebelum menunggu Midtrans.
  // disimpan sebelum QR, nomor VA, atau tagihannya dikirim ke client, jadi tidak ada yang bisa dibayar tanpa catatan
  const { data, items, serverKey } = draft;
  const id = randomUUID();
  const base = getPublicBaseUrl();
  const callbackUrl = base && `${base}/api/transactions/${id}/midtrans-callback`;
  const save = (payment_proof: PaymentProof | null) =>
    sequelize.transaction(async (t) => {
      await createTransaction({ ...data, id, status: 'pending', payment_proof }, items, t);
      return findTransactionById(id, t);
    });

  if (bank) {
    const { proof, ...va } = await createMidtransVa(serverKey, data.transaction_no, data.total, bank, callbackUrl);
    // nomor VA ikut disimpan, supaya masih bisa dilihat di Riwayat Transaksi selama belum dibayar
    return { transaction: await save(proof), va };
  }
  if (ewallet) {
    const { proof, ...payment } = await createMidtransEwallet(serverKey, data.transaction_no, data.total, ewallet, phone, callbackUrl);
    return { transaction: await save(proof), ewallet: payment };
  }
  const qris = await createMidtransQris(serverKey, data.transaction_no, data.total, callbackUrl);
  return { transaction: await save(null), qris };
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
    // uangnya sudah diterima, jadi transaksinya tetap lunas walaupun stoknya ternyata kurang
    const short = await reduceProductStock(id, updated_by, t);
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
  });
};

const getServerKey = async (owner_id: string): Promise<string> => {
  const gateway = await findPaymentGatewayByOwner(owner_id, 'MIDTRANS');
  if (!gateway) throw new BadRequestError('Midtrans tidak terhubung, status pembayaran tidak bisa dicek');
  return decrypt(gateway.server_key);
};

const findOwnTransaction = (id: string, requester: Requester) =>
  sequelize.transaction(async (t) => {
    assertUuid(id, 'id', 'Transaksi');
    const owner_id = await resolveOwnerId(requester, t);
    const transaction = await findTransactionById(id, t);
    if (!transaction || transaction.owner_id !== owner_id) throw new NotFoundError(NOT_FOUND);
    await assertBranchAccess(requester, transaction.company_id, t, NOT_FOUND);
    return transaction;
  });

export const getTransactionByIdService = findOwnTransaction;

/** Mencocokkan transaksi yang belum lunas dengan Midtrans; `cancel` menutup QR, nomor VA, atau tagihannya lebih dulu */
export const checkPaymentService = async (id: string, requester: Requester, { cancel = false } = {}) => {
  const transaction = await findOwnTransaction(id, requester);
  if (transaction.status !== 'pending') return transaction;

  const serverKey = await getServerKey(transaction.owner_id);
  if (cancel) {
    // dicatat sebelum pembayarannya ditutup, karena callback Midtrans bisa tiba sebelum balasannya
    await markPendingTransaction(id, CANCELLED_NOTE);
    await expireMidtransPayment(serverKey, transaction.transaction_no);
  }
  // pelanggan bisa saja membayar tepat sebelum ditutup, jadi statusnya selalu dibaca dari Midtrans
  const payment = await getMidtransPayment(serverKey, transaction.transaction_no);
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
  const payment = await getMidtransPayment(await getServerKey(transaction.owner_id), transaction.transaction_no);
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

  for (const owner_id of new Set(pending.map((transaction) => transaction.owner_id))) {
    try {
      const serverKey = await getServerKey(owner_id);
      for (const { id, transaction_no } of pending.filter((transaction) => transaction.owner_id === owner_id)) {
        try {
          await applyPayment(id, await getMidtransPayment(serverKey, transaction_no), 'system');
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
