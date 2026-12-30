import path from 'node:path';
import type { Transaction } from 'sequelize';
import sequelize from '../../databases';
import { ConflictError, NotFoundError, TooManyRequestsError } from '../../utils/app-error';
import { isUuid } from '../../utils/quantity';
import { hitRateLimit } from '../../utils/rate-limit';
import { notifyPaymentAnswer } from '../notifications/events';
import { findDeductions } from '../purchase-orders/deductions';
import type PurchaseOrder from '../purchase-orders/model';
import { findPurchaseOrder, lockPurchaseOrder } from '../purchase-orders/repository';
import { requireText } from '../sales-orders/validation';
import { paymentFileName, renderPaymentDocument } from './document';
import type PurchasePayment from './model';
import { findPurchasePayment, lockPurchasePayment, updatePurchasePayment } from './repository';
import { sendPaymentDocument } from './whatsapp';

const ANSWERS_PER_MINUTE = 5;

const readPayment = async (id: string, t?: Transaction): Promise<{ payment: PurchasePayment; order: PurchaseOrder }> => {
  const payment = isUuid(id) ? await findPurchasePayment({ id }, t) : null;
  if (!payment) throw new NotFoundError('Bukti pembayaran tidak ditemukan');
  return { payment, order: (await findPurchaseOrder({ id: payment.purchase_order_id }, t))! };
};

/** Yang perlu dicek supplier sebelum menjawab. Siapa pun yang punya link-nya bisa membukanya */
export const getSupplierPaymentService = async (id: string) => {
  const { payment, order } = await readPayment(id);
  const { kind, state, amount, bill_total, paid_total, paid_date, proof_url, received_at, received_by, denied_at, denied_note, cancelled_at, cancel_reason } = payment;
  return {
    id: payment.id,
    po_no: order.po_no,
    kind,
    state,
    amount,
    /** Yang sudah memotong tagihannya sebelum pembayaran ini */
    bill_total,
    deductions: (await findDeductions(order.id, payment.created_at)).map(({ kind, no, name, amount: cut }) => ({ kind, no, name, amount: cut })),
    remaining: Math.max(0, bill_total - paid_total),
    paid_date,
    proof: { url: proof_url, is_pdf: path.extname(proof_url) === '.pdf' },
    received_at,
    received_by,
    is_auto_confirmed: payment.is_auto_confirmed,
    auto_confirm_at: payment.auto_confirm_at,
    denied_at,
    denied_note,
    cancelled_at,
    cancel_reason,
    branch: { name: order.company.company_name },
    supplier: { name: order.supplier_name, contact: order.supplier_contact },
    bank: { name: order.bank_name, account_no: order.bank_account_no, account_name: order.bank_account_name },
  };
};

export const getSupplierPaymentFileService = async (id: string) => {
  const { payment, order } = await readPayment(id);
  if (payment.state === 'cancelled') throw new ConflictError('Pembayaran ini sudah dibatalkan pembeli');
  return { name: paymentFileName(order, payment), content: await renderPaymentDocument(order, payment) };
};

/** PO-nya dikunci, supaya jawaban supplier tidak bertabrakan dengan pembeli yang membatalkan atau mengirim bukti lagi */
const answer = async (id: string, change: Parameters<typeof updatePurchasePayment>[1], note: string | null): Promise<void> => {
  const { payment } = await readPayment(id);
  const wait = hitRateLimit(`supplier-payment:${payment.id}`, ANSWERS_PER_MINUTE);
  if (wait > 0) throw new TooManyRequestsError(`Terlalu sering mencoba. Coba lagi dalam ${wait} detik.`, wait);
  await sequelize.transaction(async (t) => {
    await lockPurchaseOrder(payment.purchase_order_id, t);
    await lockPurchasePayment(id, t);
    const current = await readPayment(id, t);
    if (current.payment.state === 'cancelled') throw new ConflictError('Pembayaran ini sudah dibatalkan pembeli');
    if (current.payment.state === 'received') throw new ConflictError('Uangnya sudah dipastikan diterima');
    await updatePurchasePayment(id, change, t);
    await notifyPaymentAnswer(current.order, current.payment, note, t);
  });
};

/** Dokumennya menjadi resmi, lalu dikirim ke supplier. Yang tadinya menjawab belum masih bisa menekannya sesudah uangnya masuk */
export const receiveSupplierPaymentService = async (id: string, input: { name?: unknown } | undefined) => {
  const received_by = requireText(input?.name, 'name', 'Nama', 100);
  await answer(id, { received_at: new Date(), received_by, denied_at: null, denied_by: null, denied_note: null }, null);
  await sendPaymentDocument(id);
  return getSupplierPaymentService(id);
};

export const denySupplierPaymentService = async (id: string, input: { name?: unknown; note?: unknown } | undefined) => {
  const denied_by = requireText(input?.name, 'name', 'Nama', 100);
  const denied_note = requireText(input?.note, 'note', 'Keterangan', 500);
  await answer(id, { denied_at: new Date(), denied_by, denied_note, auto_confirm_at: null }, denied_note);
  return getSupplierPaymentService(id);
};
