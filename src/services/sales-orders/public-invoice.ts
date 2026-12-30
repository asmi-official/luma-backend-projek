import type { Transaction } from 'sequelize';
import sequelize from '../../databases';
import { ConflictError, invalid, NotFoundError, TooManyRequestsError } from '../../utils/app-error';
import { isUuid } from '../../utils/quantity';
import { hitRateLimit } from '../../utils/rate-limit';
import { findCompanyById } from '../company/repository';
import { toCustomerDeliveries } from '../delivery-orders/customer-view';
import type FlexParam from '../flex-params/model';
import { CASH_VALUE_PARAM, getCustomerPaymentMethods, requireActivePaymentMethod } from '../payment-methods/service';
import { toCustomerReturns } from '../return-orders/customer-view';
import type SalesOrderItem from '../sales-order-items/model';
import type SalesTransaction from '../transactions/model';
import { readInvoiceHold, renewHold } from '../trade-promos/hold';
import { getPayableOptions, toPublicPayment, withInstructions, type OnlinePayment } from '../transactions/payment';
import { findOrderPayment } from '../transactions/repository';
import { createOnlineSale, requirePaymentAccount } from '../transactions/sale';
import { closeOrderPayments } from '../transactions/service';
import type { CreateTransactionInput } from '../transactions/types';
import { maskPhone, parsePayment } from '../transactions/validation';
import { buildInvoice } from './delivery';
import type SalesOrder from './model';
import { dueNow, isOpenBill, isTransferToCheck, needsApproval, payableTotal, summarizeBill, termsKey } from './bill';
import { findSalesOrders } from './repository';
import { assertHasInvoice } from './service';
import { prepareOrderSale } from './instalment';
import { approveTerms, requestTermsChange } from './terms';
import { parseProof, saveTransferProof } from './transfer';

const CREATED_BY = 'pelanggan';
const ATTEMPTS_PER_MINUTE = 5;
// bagian keuangan pembeli sering baru bisa membayar besoknya, tidak seperti pelanggan di depan kasir
const VA_EXPIRY_MINUTES = 24 * 60;

type OrderWithItems = SalesOrder & { items: SalesOrderItem[] };

const readOrder = async (id: string): Promise<OrderWithItems> => {
  const [order] = isUuid(id) ? await findSalesOrders({ id }) : [];
  if (!order) throw new NotFoundError('Tagihan tidak ditemukan');
  return order as OrderWithItems;
};

// tanpa login, jadi percobaan berulang dibatasi per tagihan supaya tidak membanjiri akun Midtrans usahanya
const assertNotFlooding = (id: string): void => {
  const wait = hitRateLimit(`sales-invoice:${id}`, ATTEMPTS_PER_MINUTE);
  if (wait > 0) throw new TooManyRequestsError(`Terlalu sering mencoba. Coba lagi dalam ${wait} detik.`, wait);
};

const isExpired = ({ status, payment_proof }: SalesTransaction): boolean => {
  const expires_at = payment_proof?.request?.expires_at;
  return status === 'pending' && expires_at !== undefined && new Date(expires_at).getTime() <= Date.now();
};

const toPayment = (transaction: SalesTransaction | null) => {
  if (!transaction || isExpired(transaction)) return null;
  const { payment_method } = transaction as unknown as { payment_method: FlexParam | null };
  return { ...toPublicPayment(payment_method?.value_param ?? null, transaction.payment_proof), is_test: transaction.is_test };
};

const getOptions = async (order: SalesOrder, branch: Awaited<ReturnType<typeof findCompanyById>>) => {
  const none = { methods: [], banks: [], ewallets: [] };
  if (!isOpenBill(order) || needsApproval(order)) return { ...none, transfer: null };
  const methods = await sequelize.transaction((t) => getCustomerPaymentMethods(order.owner_id, t));
  const { bank_name, bank_account_no, bank_account_name } = branch ?? {};
  return {
    ...getPayableOptions(methods, dueNow(order)),
    transfer: bank_name && bank_account_no ? { bank_name, account_no: bank_account_no, account_name: bank_account_name } : null,
  };
};

/**
 * Tagihan satu SO. Siapa pun yang punya link-nya bisa membukanya, jadi kolomnya dipilih satu per satu: alamat kirim,
 * catatan, file bukti, dan nomor utuh customer tidak ikut.
 */
export const getSalesInvoiceService = async (id: string) => {
  const order = await readOrder(id);
  const branch = await findCompanyById(order.company_id);
  const promo_hold = await readInvoiceHold(order);
  const payment = await findOrderPayment(id, [order.paid_at ? 'paid' : 'pending']);
  return {
    id: order.id,
    so_no: order.so_no,
    status: order.status,
    created_at: order.created_at,
    paid_at: order.paid_at,
    sent_at: order.sent_at,
    reason: order.reject_reason,
    customer_po_no: order.customer_po_no,
    customer: { name: order.buyer_name, phone: maskPhone(order.contact_phone) },
    branch: { id: order.company_id, name: branch?.company_name ?? '-', address: branch?.address ?? null },
    items: order.items.map(({ id: item_id, product_name, unit, pack_unit, pack_size, quantity, price, normal_price, is_bonus, lead_time_days }) => ({ id: item_id, product_name, unit, pack_unit, pack_size, quantity, price, normal_price, is_bonus, lead_time_days })),
    total: order.total,
    ...summarizeBill(order),
    credit_amount: order.credit_amount,
    terms: {
      payment_term: order.payment_term,
      deposit_amount: order.deposit_amount,
      balance_due: order.balance_due,
      tempo_days: order.tempo_days,
      due_date: order.due_date,
      deposit_refundable: order.deposit_refundable,
      key: termsKey(order),
      needs_approval: needsApproval(order),
      approved_at: order.approved_at,
      approved_by: order.approved_by,
      change_request: order.change_request,
    },
    // harga promonya pasti sampai jam ini; is_lapsed = masih bisa dibayar selama jatahnya belum dipakai pembeli lain
    promo_hold,
    started_at: order.started_at,
    is_closed: order.written_off_at !== null,
    refund: order.refund_due ? { amount: order.refund_due, refunded_at: order.refunded_at } : null,
    options: await getOptions(order, branch),
    payment: toPayment(payment),
    deliveries: toCustomerDeliveries(order.deliveries),
    returns: toCustomerReturns(order.returns),
    transfer: order.transfer_proof_at ? { sent_at: order.transfer_proof_at, reject_reason: order.transfer_reject_reason } : null,
  };
};

/** Dokumen yang sama dengan yang dikirim ke WhatsApp customer, supaya bisa diunduh lagi kalau hilang */
export const getSalesInvoiceFileService = async (id: string) => {
  const order = await readOrder(id);
  assertHasInvoice(order);
  return buildInvoice(order);
};

const readPayableOrder = async (id: string): Promise<OrderWithItems> => {
  const order = await readOrder(id);
  if (!isOpenBill(order)) throw new ConflictError('Pesanan ini tidak menunggu pembayaran. Muat ulang halamannya.');
  if (needsApproval(order)) throw new ConflictError('Setujui dulu cara bayarnya, lalu bayar');
  if (isTransferToCheck(order)) throw new ConflictError('Bukti transfer Anda masih dicek penjual');
  assertNotFlooding(id);
  return order;
};

const parseOnlinePayment = (input: CreateTransactionInput, contact_phone: string): OnlinePayment => {
  const payment = parsePayment({ ...input, phone: input?.phone || contact_phone });
  if (payment.method === CASH_VALUE_PARAM) throw invalid('payment_method', 'Pesanan ini dibayar online atau dengan transfer bank');
  return payment;
};

/** Hanya satu pembayaran yang terbuka: yang lama ditutup dulu, dan kalau ternyata sudah dibayar tidak dibuat yang baru */
const isPaidAfterClosing = async (order: OrderWithItems): Promise<boolean> => {
  await closeOrderPayments(order.id, 'Customer mengganti cara bayar', CREATED_BY);
  const now = await readOrder(order.id);
  return !isOpenBill(now) || now.transfers.length !== order.transfers.length;
};

/** Pembayaran penuh langsung menjadi penjualannya. DP dan sisanya hanya mencatat uangnya, jadi tanpa barang */
const preparePayment = async (order: OrderWithItems, method_id: string, t: Transaction) => {
  const { data, items } = await prepareOrderSale(order, method_id, t);
  const due = dueNow(order);
  if (order.payment_term === 'full' && due === payableTotal(order)) return { data, items };
  return { data: { ...data, subtotal: due, total: due }, items: [] };
};

export const paySalesInvoiceService = async (id: string, input: CreateTransactionInput) => {
  const order = await readPayableOrder(id);
  const payment = parseOnlinePayment(input, order.contact_phone);
  if (await isPaidAfterClosing(order)) return getSalesInvoiceService(id);
  const minutes = await renewHold(order, false);

  const draft = await sequelize.transaction(async (t) => {
    const method = await requireActivePaymentMethod(order.owner_id, payment.method, t);
    const { data, items } = await preparePayment(order, method.id, t);
    const account = await requirePaymentAccount(payment, data.total, order.owner_id, t);
    return { data: { ...data, user_id: order.owner_id, created_by: CREATED_BY, updated_by: CREATED_BY }, items, payment, account };
  });
  await createOnlineSale({ ...draft, va_expiry_minutes: Math.min(VA_EXPIRY_MINUTES, minutes ?? VA_EXPIRY_MINUTES) }, withInstructions);
  return getSalesInvoiceService(id);
};

export const sendTransferProofService = async (id: string, file: Express.Multer.File | undefined) => {
  const order = await readPayableOrder(id);
  if (!(await findCompanyById(order.company_id))?.bank_account_no) throw new ConflictError('Penjual ini tidak menerima transfer bank. Pilih cara bayar lain.');
  const proof = parseProof(file);
  if (await isPaidAfterClosing(order)) return getSalesInvoiceService(id);
  await renewHold(order, true);
  await saveTransferProof(id, proof);
  return getSalesInvoiceService(id);
};

/** Yang tidak punya pesanan dengan id itu dijawab sama seperti tagihan yang tidak ada */
export const approveSalesInvoiceService = async (id: string, input: { name?: unknown; terms_key?: unknown } | undefined) => {
  await approveTerms((await readOrder(id)).id, input);
  return getSalesInvoiceService(id);
};

export const requestSalesInvoiceChangeService = async (id: string, input: { change?: unknown } | undefined) => {
  await requestTermsChange((await readOrder(id)).id, input);
  return getSalesInvoiceService(id);
};
