import type { Transaction } from 'sequelize';
import { InternalServerError } from '../../utils/app-error';
import { paidShare } from '../../utils/discount';
import { findCompanyById } from '../company/repository';
import { findFlexParamIdsByName } from '../flex-params/repository';
import { notifySalesOrderDeposit, notifySalesOrderPaid } from '../notifications/events';
import { PAYMENT_METHOD_TYPE_PARAM } from '../payment-methods/service';
import { depositOf } from '../payment-terms/terms';
import { countOrderRefunds } from '../return-orders/counted';
import type SalesOrderItem from '../sales-order-items/model';
import type { PaymentProof } from '../transactions/model';
import { createTransaction, hasTestInstalment } from '../transactions/repository';
import { createTransactionNo, requireSaleSource } from '../transactions/sale';
import { billedTotal, payableTotal } from './bill';
import { findOrderCosts } from './cost';
import type SalesOrder from './model';
import { createTransfer, findOrderItems, sumTransfers, updateSalesOrder } from './repository';

const MAX_CUSTOMER_NAME = 100;

/** Isi transaksi untuk pembayaran penuh satu SO, dengan harga yang disepakati di SO-nya */
export const prepareOrderSale = async (order: SalesOrder & { items?: SalesOrderItem[] }, payment_method_id: string, t: Transaction) => {
  const { items = [], owner_id } = order;
  const costs = await findOrderCosts(order.id, t);
  const total = payableTotal(order);
  // potongan SO dibagi ke barangnya, supaya laporan per produk sama dengan uang yang diterima
  const share = paidShare(order);
  return {
    data: {
      transaction_no: createTransactionNo(),
      source_id: await requireSaleSource('SALES ORDER', t),
      payment_method_id,
      subtotal: total,
      discount: 0,
      tax_rate: 0,
      tax: 0,
      total,
      company_id: order.company_id,
      owner_id,
      customer_name: order.buyer_name.slice(0, MAX_CUSTOMER_NAME),
      customer_phone: order.contact_phone,
      sales_order_id: order.id,
    },
    items: items.map(({ product_id, product_name, quantity, price, normal_price }) => ({
      product_id,
      product_name,
      quantity,
      normal_price: Number(normal_price ?? price),
      price: Number(price) * share,
      cost_price: costs.get(product_id) ?? 0,
      promo_id: null,
      // yang dipotong saat DO, bukan saat dibayar
      made_to_order: false,
    })),
  };
};

const TRANSFER_VALUE_PARAM = 'TRANSFER BANK';

const requireTransferMethod = async (t: Transaction): Promise<string> => {
  const [method_id] = await findFlexParamIdsByName(PAYMENT_METHOD_TYPE_PARAM, [TRANSFER_VALUE_PARAM], t);
  if (!method_id) throw new InternalServerError('Master data Transfer Bank belum ada, jalankan migration');
  return method_id;
};

type Completion = { paid_at: Date; excess: number; is_test: boolean };

/** SO menjadi lunas. Return yang sudah memotong tagihannya baru sekarang mengurangi penjualan, karena penjualannya juga baru ada sekarang */
export const completeOrder = async (order: SalesOrder, { paid_at, excess, is_test }: Completion, updated_by: string, t: Transaction): Promise<void> => {
  await updateSalesOrder(
    order.id,
    {
      status: order.status === 'sent' ? 'sent' : 'paid',
      paid_at,
      started_at: order.started_at ?? paid_at,
      is_test,
      ...(excess > 0 && { refund_due: excess }),
      ...(order.status === 'cancelled' && { cancelled_at: null, reject_reason: null }),
      ...(order.written_off_at && { written_off_at: null, written_off_by: null, written_off_reason: null, deposit_forfeited: null }),
      updated_by,
    },
    t
  );
  await countOrderRefunds(order.id, paid_at, is_test, t);
  await notifySalesOrderPaid(order, t);
};

export type Instalment = {
  amount: number;
  at: Date;
  recorded_by: string;
  /** Lewat transfer bank */
  proof_url?: string;
  /** Lewat Midtrans */
  transaction?: { id: string; payment_method_id: string };
  user_id?: string;
};

const buildTransferProof = async (order: SalesOrder, total: number, proof_url: string | null, t: Transaction): Promise<PaymentProof> => {
  const branch = await findCompanyById(order.company_id, t);
  return {
    provider: 'TRANSFER',
    transaction_id: null,
    reference_id: null,
    transaction_status: 'settlement',
    gross_amount: String(total),
    issuer: null,
    acquirer: null,
    settlement_time: null,
    ...(proof_url && { proof_url }),
    ...(branch?.bank_name && { bank: branch.bank_name, account_no: branch.bank_account_no! }),
  };
};

type LastPayment = Pick<Instalment, 'at' | 'proof_url' | 'transaction' | 'user_id'>;

/**
 * Kalau semua uangnya sudah cukup untuk tagihannya, SO menjadi satu penjualan penuh di tanggal ini: DP sebelumnya belum pernah dihitung.
 * SO-nya sudah dikunci dan dibaca ulang pemanggil. Balasannya true kalau menjadi lunas
 */
export const settleWhenEnough = async (order: SalesOrder, { at, proof_url, transaction, user_id }: LastPayment, updated_by: string, t: Transaction): Promise<boolean> => {
  const received = await sumTransfers(order.id, t);
  const billed = billedTotal(order);
  if (received < billed) return false;
  const method_id = transaction?.payment_method_id ?? (await requireTransferMethod(t));
  const { data, items } = await prepareOrderSale(Object.assign(order, { items: await findOrderItems(order.id, t) }), method_id, t);
  const is_test = await hasTestInstalment(order.id, t);
  // rincian Midtrans-nya tetap di transaksi partial, supaya nominalnya cocok dengan dashboard Midtrans
  const payment_proof = transaction ? null : await buildTransferProof(order, data.total, proof_url ?? null, t);
  const author = { user_id: user_id ?? order.owner_id, created_by: updated_by, updated_by };
  await createTransaction({ ...data, ...author, status: 'paid', paid_at: at, payment_proof, is_test }, items, t);
  await completeOrder(order, { paid_at: at, excess: received - billed, is_test }, updated_by, t);
  return true;
};

/** Satu uang masuk yang belum tentu cukup: DP, transfer yang kurang, atau pelunasan. SO-nya sudah dikunci pemanggil */
export const recordInstalment = async (order: SalesOrder, instalment: Instalment, updated_by: string, t: Transaction): Promise<boolean> => {
  const { amount, at, recorded_by, proof_url = null, transaction } = instalment;
  await createTransfer({ sales_order_id: order.id, amount, proof_url, transaction_id: transaction?.id ?? null, recorded_by, owner_id: order.owner_id }, t);
  if (await settleWhenEnough(order, instalment, updated_by, t)) return true;
  if (order.payment_term === 'deposit' && order.status === 'confirmed' && (await sumTransfers(order.id, t)) >= Math.min(depositOf(order), billedTotal(order))) {
    await updateSalesOrder(order.id, { status: 'paid', started_at: at, updated_by }, t);
    await notifySalesOrderDeposit(order, t);
  }
  return false;
};
