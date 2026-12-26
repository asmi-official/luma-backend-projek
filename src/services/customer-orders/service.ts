import sequelize from '../../databases';
import { invalid, NotFoundError, TooManyRequestsError } from '../../utils/app-error';
import { isUuid } from '../../utils/quantity';
import { hitRateLimit } from '../../utils/rate-limit';
import { findCompanyById } from '../company/repository';
import { findMenuBranch } from '../customer-menu/service';
import { CASH_VALUE_PARAM } from '../payment-methods/service';
import type { PaymentProof } from '../transactions/model';
import type { OnlinePayment, PaymentReply } from '../transactions/payment';
import { findTransactionById } from '../transactions/repository';
import { createOnlineSale, prepareSale, requirePaymentAccount } from '../transactions/sale';
import { parseItems, parsePayment, parsePhone } from '../transactions/validation';
import type TransactionItem from '../transaction-items/model';
import type { CreateCustomerOrderInput } from './types';

const CREATED_BY = 'pelanggan';
const MAX_NAME = 100;

// tanpa login, jadi pesanan iseng dibatasi supaya tidak membanjiri riwayat usaha dan akun Midtrans-nya
const BRANCH_ORDERS_PER_MINUTE = 60;
const PHONE_ORDERS_PER_MINUTE = 5;

const assertNotFlooding = (company_id: string, phone: string): void => {
  const wait = Math.max(
    hitRateLimit(`order-phone:${phone}`, PHONE_ORDERS_PER_MINUTE),
    hitRateLimit(`order-branch:${company_id}`, BRANCH_ORDERS_PER_MINUTE)
  );
  if (wait > 0) throw new TooManyRequestsError(`Terlalu banyak pesanan. Coba lagi dalam ${wait} detik.`, wait);
};

const parseName = (value: unknown): string => {
  const name = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  if (!name) throw invalid('customer_name', 'Nama wajib diisi');
  if (name.length > MAX_NAME) throw invalid('customer_name', `Nama maksimal ${MAX_NAME} karakter`);
  return name;
};

const parseOnlinePayment = (input: CreateCustomerOrderInput, customer_phone: string): OnlinePayment => {
  const payment = parsePayment({ ...input, phone: input.phone || customer_phone });
  if (payment.method === CASH_VALUE_PARAM) throw invalid('payment_method', 'Bayar tunai langsung di kasir');
  return payment;
};

// link pesanan bisa dibuka lagi kapan saja, jadi cara membayarnya ikut disimpan sampai lunas atau kedaluwarsa
const withInstructions = (proof: PaymentProof, { qris, va, ewallet }: PaymentReply): PaymentProof => ({
  ...proof,
  request: {
    qr_url: qris?.qr_url ?? ewallet?.qr_url ?? null,
    pay_url: ewallet?.pay_url ?? null,
    expires_at: (qris ?? va ?? ewallet)!.expires_at.toISOString(),
  },
});

/** Pesanan pelanggan dari menu QR; disimpan sebagai transaksi pending sampai Midtrans menerima uangnya */
export const createCustomerOrderService = async (input: CreateCustomerOrderInput = {}) => {
  const customer_name = parseName(input.customer_name);
  const customer_phone = parsePhone(input.customer_phone, 'customer_phone', 'Nomor WhatsApp');
  const payment = parseOnlinePayment(input, customer_phone);
  const quantities = parseItems(input.items);

  const draft = await sequelize.transaction(async (t) => {
    const branch = await findMenuBranch(input.company_id ?? '', t);
    assertNotFlooding(branch.id, customer_phone);
    const { items, data } = await prepareSale({ source: 'QR MENU', method: payment.method, quantities, total: input.total }, branch, t);
    const account = await requirePaymentAccount(payment, data.total, branch.owner_id, t);
    const author = { user_id: branch.owner_id, created_by: CREATED_BY, updated_by: CREATED_BY };
    return { data: { ...data, ...author, customer_name, customer_phone }, items, payment, account };
  });
  const { id } = await createOnlineSale(draft, withInstructions);
  return getCustomerOrderService(id);
};

/** "0812****7890": link pesanan bisa diteruskan ke orang lain, jadi nomornya tidak ditulis utuh */
const maskPhone = (phone: string): string => `${phone.slice(0, 4)}****${phone.slice(-4)}`;

type OrderRelations = { items: TransactionItem[]; payment_method: { value_param: string } | null };

/**
 * Invoice untuk pelanggan. Siapa pun yang punya link-nya bisa membukanya, jadi kolomnya dipilih satu per satu: harga
 * modal, catatan stok, dan data Midtrans usaha tidak ikut. Transaksi Kasir tidak bisa dibuka dari sini.
 */
export const getCustomerOrderService = async (id: string) => {
  const order = isUuid(id) ? await findTransactionById(id) : null;
  if (!order?.customer_phone) throw new NotFoundError('Pesanan tidak ditemukan');

  const { items, payment_method } = order as unknown as OrderRelations;
  const branch = await findCompanyById(order.company_id);
  const { bank, va_number, biller_code, issuer, request } = order.payment_proof ?? {};
  return {
    id: order.id,
    invoice_no: order.transaction_no,
    status: order.status,
    is_test: order.is_test,
    created_at: order.created_at,
    paid_at: order.paid_at,
    customer: { name: order.customer_name, phone: maskPhone(order.customer_phone) },
    branch: { id: order.company_id, name: branch?.company_name ?? '-', address: branch?.address ?? null, phone: branch?.phone ?? null },
    items: items.map(({ product_name, quantity, price }) => ({ name: product_name, quantity, price: Number(price) })),
    subtotal: Number(order.subtotal),
    discount: Number(order.discount),
    tax_rate: Number(order.tax_rate),
    tax: Number(order.tax),
    total: Number(order.total),
    payment: {
      method: payment_method?.value_param ?? null,
      issuer: issuer ?? null,
      bank: bank ?? null,
      va_number: va_number ?? null,
      biller_code: biller_code ?? null,
      qr_url: request?.qr_url ?? null,
      pay_url: request?.pay_url ?? null,
      expires_at: request?.expires_at ?? null,
    },
  };
};
