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
import { getPayableOptions, toPublicPayment, withInstructions, type OnlinePayment } from '../transactions/payment';
import { findOrderPayment } from '../transactions/repository';
import { createOnlineSale, requirePaymentAccount } from '../transactions/sale';
import { closeOrderPayments } from '../transactions/service';
import type { CreateTransactionInput } from '../transactions/types';
import { maskPhone, parsePayment } from '../transactions/validation';
import { buildInvoice } from './delivery';
import type SalesOrder from './model';
import { isTransferToCheck, payableTotal, transferredAmount } from './model';
import { findSalesOrders } from './repository';
import { assertHasInvoice } from './service';
import { prepareOrderSale } from './settlement';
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
  if (order.status !== 'confirmed') return { ...none, transfer: null };
  const methods = await sequelize.transaction((t) => getCustomerPaymentMethods(order.owner_id, t));
  const { bank_name, bank_account_no, bank_account_name } = branch ?? {};
  return {
    // pembayaran online selalu sebesar tagihan penuh, jadi sisa transfer hanya bisa dilunasi dengan transfer lagi
    ...(order.transfers.length > 0 ? none : getPayableOptions(methods, payableTotal(order))),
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
    items: order.items.map(({ id: item_id, product_name, unit, quantity, price, lead_time_days }) => ({ id: item_id, product_name, unit, quantity, price, lead_time_days })),
    total: order.total,
    transferred: transferredAmount(order),
    remaining: order.paid_at ? 0 : Math.max(0, payableTotal(order) - transferredAmount(order)),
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
  if (order.status !== 'confirmed') throw new ConflictError('Pesanan ini tidak menunggu pembayaran. Muat ulang halamannya.');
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
const isPaidAfterClosing = async (id: string): Promise<boolean> => {
  await closeOrderPayments(id, 'Customer mengganti cara bayar', CREATED_BY);
  return (await readOrder(id)).status !== 'confirmed';
};

export const paySalesInvoiceService = async (id: string, input: CreateTransactionInput) => {
  const order = await readPayableOrder(id);
  if (order.transfers.length > 0) throw new ConflictError('Pesanan ini sudah dibayar sebagian dengan transfer. Kirim sisanya dengan transfer juga.');
  const payment = parseOnlinePayment(input, order.contact_phone);
  if (await isPaidAfterClosing(id)) return getSalesInvoiceService(id);

  const draft = await sequelize.transaction(async (t) => {
    const method = await requireActivePaymentMethod(order.owner_id, payment.method, t);
    const { data, items } = await prepareOrderSale(order, method.id, t);
    const account = await requirePaymentAccount(payment, data.total, order.owner_id, t);
    return { data: { ...data, user_id: order.owner_id, created_by: CREATED_BY, updated_by: CREATED_BY }, items, payment, account };
  });
  await createOnlineSale({ ...draft, va_expiry_minutes: VA_EXPIRY_MINUTES }, withInstructions);
  return getSalesInvoiceService(id);
};

export const sendTransferProofService = async (id: string, file: Express.Multer.File | undefined) => {
  const order = await readPayableOrder(id);
  if (!(await findCompanyById(order.company_id))?.bank_account_no) throw new ConflictError('Penjual ini tidak menerima transfer bank. Pilih cara bayar lain.');
  const proof = parseProof(file);
  if (!(await isPaidAfterClosing(id))) await saveTransferProof(id, proof);
  return getSalesInvoiceService(id);
};
