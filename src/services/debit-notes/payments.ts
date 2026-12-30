import type { Transaction } from 'sequelize';
import sequelize from '../../databases';
import { ConflictError, NotFoundError } from '../../utils/app-error';
import { parseEvidence } from '../../utils/file-signature';
import type { JwtPayload } from '../../utils/jwt';
import { assertUuid } from '../../utils/quantity';
import { wibDate } from '../../utils/time';
import type DebitNotePayment from '../debit-note-payments/model';
import type { DebitNotePaymentAttributes } from '../debit-note-payments/model';
import { updateRepayment } from '../debit-note-payments/repository';
import { signerName } from '../delivery-orders/lock';
import { remainingBill } from '../purchase-orders/bill';
import { cutPayable } from '../purchase-orders/credit';
import { lockOwnPurchaseOrder, saveOrderFile } from '../purchase-orders/lock';
import { recordClaimPayment } from '../purchases/purchase-order';
import { correctStockCosts } from '../debit-note-items/repository';
import { findBatchProductIds } from '../inventory/repository';
import { syncProductCosts } from '../products/costing';
import { parseReason } from '../sales-orders/validation';
import { remainingAmount, remainingQuantity } from './bill';
import type DebitNote from './model';
import { updateDebitNote } from './repository';
import { restock } from './restock';
import { assertNoteStatus, getDebitNoteService, lockOwnNote } from './service';
import { subjectOf } from './subject';
import type { AcceptRepaymentInput } from './types';
import { parseRepaid, parseReplaced } from './validation';
import { sendNoteDocument } from './whatsapp';

type File = Express.Multer.File | undefined;
type Accepting = { note: DebitNote; payment: DebitNotePayment; input: AcceptRepaymentInput; photo: File; by: string; requester: JwtPayload };
type Accepted = Pick<DebitNotePaymentAttributes, 'accepted_amount'> & Partial<Pick<DebitNotePaymentAttributes, 'accepted_quantity' | 'photo_url'>>;

const lockWaiting = async (id: string, payment_id: string, requester: JwtPayload, t: Transaction): Promise<{ note: DebitNote; payment: DebitNotePayment }> => {
  const note = await lockOwnNote(id, requester, t);
  const payment = note.payments.find((row) => row.id === assertUuid(payment_id, 'payment_id', 'Penggantian'));
  if (!payment) throw new NotFoundError('Penggantian tidak ditemukan');
  if (payment.status !== 'waiting') throw new ConflictError('Penggantian ini sudah dicek');
  assertNoteStatus(note, 'open');
  return { note, payment };
};

/** Uangnya sudah terlihat di rekening. Yang masuk lebih sedikit tetap dicatat, sisanya ditagih lagi */
const acceptTransfer = async ({ note, payment, input, requester }: Accepting, t: Transaction): Promise<Accepted> => {
  const amount = parseRepaid(input.amount, remainingAmount(note));
  await recordClaimPayment(note, { amount, note: `${note.note_no}, ${subjectOf(note).name}`, purchase_date: wibDate(new Date()), proof: { id: null, url: payment.proof_url! } }, requester, t);
  return { accepted_amount: amount };
};

const acceptOffset = async ({ payment, by, requester }: Accepting, t: Transaction): Promise<Accepted> => {
  const order = await lockOwnPurchaseOrder(payment.purchase_order_id!, requester, t);
  // PO-nya bisa saja dibayar atau di-return sesudah supplier mengirim jawabannya
  if (order.paid_at || remainingBill(order) < payment.amount) throw new ConflictError(`Sisa tagihan ${order.po_no} sudah lebih kecil dari potongannya. Pilih Tidak Sesuai supaya supplier memilih PO lain atau transfer`);
  await cutPayable(order.id, { amount: payment.amount, at: new Date(), by, updated_by: requester.email }, t);
  return { accepted_amount: payment.amount };
};

/** Hanya yang datang dalam kondisi baik yang dihitung; selebihnya tetap ditagih */
const acceptGoods = async ({ note, payment, input, photo, requester }: Accepting, t: Transaction): Promise<Accepted> => {
  const file = parseEvidence(photo, 'photo', 'Foto barang', 'barang-pengganti');
  const quantity = parseReplaced(input.quantity, Math.min(payment.quantity!, remainingQuantity(note)!), note.promo!.free_product!.unit);
  await restock(note, quantity, requester, t);
  const { url } = await saveOrderFile(file, payment.id, 'FILE_DEBIT_NOTE', requester, t);
  return { accepted_quantity: quantity, accepted_amount: quantity * note.unit_value!, photo_url: url };
};

const ACCEPT = { transfer: acceptTransfer, offset: acceptOffset, goods: acceptGoods } as const;

/** Persetujuan kedua pihak yang terakhir. Baru di sini hutang, Pengeluaran, atau stok berubah, dan Lunas tidak pernah terjadi sendiri */
export const acceptRepaymentService = async (id: string, payment_id: string, input: AcceptRepaymentInput = {}, photo: File, requester: JwtPayload) => {
  await sequelize.transaction(async (t) => {
    const { note, payment } = await lockWaiting(id, payment_id, requester, t);
    const by = await signerName(requester, t);
    const accepted = await ACCEPT[payment.method]({ note, payment, input, photo, by, requester }, t);
    const decided_at = new Date();
    await updateRepayment(payment.id, { ...accepted, status: 'accepted', decided_at, decided_by: by }, t);
    const isPaid = remainingAmount(note) <= Number(accepted.accepted_amount);
    if (isPaid && note.type === 'price') await syncProductCosts(await findBatchProductIds(await correctStockCosts(id, requester.email, t), t), t);
    await updateDebitNote(id, { ...(isPaid && { status: 'paid', paid_at: decided_at, paid_by: by }), updated_by: requester.email }, t);
  });
  await sendNoteDocument(id);
  return getDebitNoteService(id, requester);
};

/** Supplier dikabari alasannya dan mengirim lagi lewat link yang sama */
export const rejectRepaymentService = async (id: string, payment_id: string, input: { reason?: unknown } | undefined, requester: JwtPayload) => {
  const reject_reason = parseReason(input?.reason);
  await sequelize.transaction(async (t) => {
    const { payment } = await lockWaiting(id, payment_id, requester, t);
    await updateRepayment(payment.id, { status: 'rejected', reject_reason, decided_at: new Date(), decided_by: await signerName(requester, t) }, t);
    await updateDebitNote(id, { updated_by: requester.email }, t);
  });
  await sendNoteDocument(id);
  return getDebitNoteService(id, requester);
};
