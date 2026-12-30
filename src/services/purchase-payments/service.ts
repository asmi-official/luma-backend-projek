import type { Transaction } from 'sequelize';
import sequelize from '../../databases';
import { ConflictError, NotFoundError } from '../../utils/app-error';
import type { JwtPayload } from '../../utils/jwt';
import { assertUuid } from '../../utils/quantity';
import { wibDate } from '../../utils/time';
import { signerName } from '../delivery-orders/lock';
import { dueDateFrom } from '../payment-terms/terms';
import { lockOwnPurchaseOrder, readOwnPurchaseOrder, saveOrderFile } from '../purchase-orders/lock';
import type PurchaseOrder from '../purchase-orders/model';
import { parseTransferProof } from '../purchase-orders/proof';
import { updatePurchaseOrder } from '../purchase-orders/repository';
import { toView } from '../purchase-orders/view';
import { recordOrderRefund } from '../purchases/purchase-order';
import { parseReason } from '../sales-orders/validation';
import { paymentFileName, renderPaymentDocument } from './document';
import type PurchasePayment from './model';
import { hasOpenRefund, replaceExpenseProof, updatePurchasePayment } from './repository';
import { resendPaymentDocument } from './whatsapp';

type File = Express.Multer.File | undefined;

const pickPayment = ({ payments }: PurchaseOrder, id: string): PurchasePayment => {
  const payment = payments.find((row) => row.id === assertUuid(id, 'payment_id', 'Pembayaran'));
  if (!payment) throw new NotFoundError('Pembayaran tidak ditemukan');
  return payment;
};

const readView = (order_id: string, requester: JwtPayload) => sequelize.transaction(async (t) => toView(await readOwnPurchaseOrder(order_id, requester, t)));

export const getPaymentDocumentService = async (order_id: string, id: string, requester: JwtPayload) => {
  const order = await sequelize.transaction((t) => readOwnPurchaseOrder(order_id, requester, t));
  const payment = pickPayment(order, id);
  return { name: paymentFileName(order, payment), content: await renderPaymentDocument(order, payment) };
};

const replaceProof = async (payment: PurchasePayment, file: Express.Multer.File, requester: JwtPayload, t: Transaction): Promise<string> => {
  const proof = await saveOrderFile(file, payment.purchase_order_id, 'FILE_PURCHASE_ORDER', requester, t);
  await replaceExpenseProof(payment.purchase_id, proof, requester.email, t);
  return proof.url;
};

/** Kirim ulang, boleh dengan bukti yang lebih jelas. Supplier yang tadinya bilang belum diminta mengecek lagi */
export const resendPaymentService = async (order_id: string, id: string, file: File, requester: JwtPayload) => {
  const proof = file && parseTransferProof(file);
  await sequelize.transaction(async (t) => {
    const payment = pickPayment(await lockOwnPurchaseOrder(order_id, requester, t), id);
    if (payment.state === 'cancelled') throw new ConflictError('Pembayaran ini sudah dibatalkan');
    if (payment.state === 'received') {
      if (proof) throw new ConflictError('Supplier sudah menerima uangnya, jadi buktinya tidak bisa diganti');
      return;
    }
    const change = proof ? { proof_url: await replaceProof(payment, proof, requester, t) } : {};
    await updatePurchasePayment(id, { ...change, denied_at: null, denied_by: null, denied_note: null }, t);
  });
  await resendPaymentDocument(id);
  return readView(order_id, requester);
};

/** Uang yang sudah kembali, atau masih ditunggu, hanya masuk akal kalau pembayarannya memang terjadi */
const assertNothingRefunded = async ({ id, expenses }: PurchaseOrder, { amount }: PurchasePayment, t: Transaction): Promise<void> => {
  const spent = expenses.reduce((sum, { total_amount }) => sum + Number(total_amount), 0);
  if (spent < amount) throw new ConflictError('Supplier sudah mengembalikan uang untuk PO ini, jadi pembayarannya tidak bisa dibatalkan');
  if (await hasOpenRefund(id, t)) throw new ConflictError('Masih ada return uang kembali untuk PO ini. Batalkan return-nya dulu');
};

/**
 * Transfer yang gagal atau salah rekening: PO kembali belum lunas, dan Pengeluarannya dibalik hari ini.
 * Yang dikonfirmasi otomatis juga masih bisa, karena supplier belum pernah memastikannya.
 */
export const cancelPaymentService = async (order_id: string, id: string, input: { reason?: unknown } | undefined, requester: JwtPayload) => {
  const cancel_reason = parseReason(input?.reason);
  return sequelize.transaction(async (t) => {
    const order = await lockOwnPurchaseOrder(order_id, requester, t);
    const payment = pickPayment(order, id);
    if (payment.state === 'cancelled') throw new ConflictError('Pembayaran ini sudah dibatalkan');
    if (payment.received_by) throw new ConflictError('Supplier sudah menerima uangnya, jadi pembayaran ini tidak bisa dibatalkan');
    if (payment.state === 'waiting') throw new ConflictError('Supplier belum menjawab. Pembayaran bisa dibatalkan kalau supplier bilang uangnya belum diterima');
    if (order.status === 'cancelled') throw new ConflictError('PO ini sudah dibatalkan');
    await assertNothingRefunded(order, payment, t);
    await recordOrderRefund(order, { amount: payment.amount, note: `Pembayaran batal ${order.po_no}`, purchase_date: wibDate(new Date()), proof: null }, requester, t);
    await updatePurchasePayment(id, { received_at: null, cancelled_at: new Date(), cancelled_by: await signerName(requester, t), cancel_reason }, t);
    // DP atau pelunasan lain yang masih berlaku tetap terhitung
    const rest = (order.paid_amount ?? 0) - payment.amount;
    const due_date = order.received_at && dueDateFrom(order.received_at, order);
    await updatePurchaseOrder(order_id, { paid_at: null, paid_by: null, paid_amount: rest > 0 ? rest : null, due_date, updated_by: requester.email }, t);
    return toView(await readOwnPurchaseOrder(order_id, requester, t));
  });
};
