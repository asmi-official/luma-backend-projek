import type { Transaction } from 'sequelize';
import sequelize from '../../databases';
import { ConflictError, invalid, NotFoundError } from '../../utils/app-error';
import { parseEvidence } from '../../utils/file-signature';
import { shownPrice } from '../../utils/pack';
import { rupiah } from '../../utils/pdf';
import { formatQuantity, isUuid } from '../../utils/quantity';
import { wibDate } from '../../utils/time';
import type { DebitNotePaymentCreationAttributes, RepaymentMethod } from '../debit-note-payments/model';
import { createRepayment, findSupplierPayables } from '../debit-note-payments/repository';
import { uploadDocumentService } from '../documents/service';
import { notifyDebitNote } from '../notifications/events';
import { requireText } from '../sales-orders/validation';
import { findUsages } from '../trade-promo-usages/repository';
import { withClaims } from '../trade-promo-usages/claim';
import { assertNotFlooding, assertSameVersion, pendingChange, versionOf, withChangeRequest } from '../trade-promos/agreement';
import type { AgreementAnswerInput } from '../trade-promos/types';
import { paidAmount, remainingAmount, remainingQuantity, waitingPayment } from './bill';
import type DebitNote from './model';
import { buildProof } from './proof';
import { findDebitNote, lockDebitNote, updateDebitNote } from './repository';
import { canRestock } from './restock';
import { agreementsOf, subjectOf } from './subject';
import type { RepaymentInput } from './types';
import { parseMethod, parseRepaid, parseReplaced, parseSentOn } from './validation';
import { buildNoteDocument, sendNoteDocument } from './whatsapp';

const ANSWERED_BY = 'supplier';
/** Waktu supplier mengganti sesudah menyetujui klaimnya */
const DAYS_TO_PAY = 14;

const readNote = async (id: string, t?: Transaction): Promise<DebitNote> => {
  const note = isUuid(id) ? await findDebitNote({ id }, t) : null;
  if (!note) throw new NotFoundError('Debit note tidak ditemukan');
  return note;
};

/** Pilihan menggantinya, hanya selama klaimnya sudah disetujui dan belum ada yang menunggu dicek */
const readOptions = async (note: DebitNote, t: Transaction) => {
  if (note.status !== 'open' || waitingPayment(note)) return null;
  const { bank_name, bank_account_no, bank_account_name } = note.company;
  return {
    bank: bank_account_no ? { name: bank_name, account_no: bank_account_no, account_name: bank_account_name } : null,
    orders: await findSupplierPayables(note, t),
    goods: (remainingQuantity(note) ?? 0) > 0 && (await canRestock(note, t)),
  };
};

const toPriceItem = ({ order_item, quantity, billed_price, agreed_price, amount }: DebitNote['items'][number]) => {
  const { name, unit, pack_unit, pack_size } = order_item;
  const pack = { quantity, pack_size };
  return { name, unit, pack_unit, pack_size, quantity, billed_price: shownPrice({ ...pack, price: billed_price }), agreed_price: shownPrice({ ...pack, price: agreed_price }), amount };
};

const toPayment = ({ id, method, status, amount, quantity, accepted_amount, accepted_quantity, sent_on, sent_by, proof_url, purchase_order, reject_reason, decided_at }: DebitNote['payments'][number]) => ({
  id, method, status, amount, quantity, accepted_amount, accepted_quantity, sent_on, sent_by, proof_url, po_no: purchase_order?.po_no ?? null, reject_reason, decided_at,
});

/** Siapa pun yang punya link-nya bisa membukanya. Harga jual, nomor WhatsApp, dan alamat customer tidak ikut */
export const getPublicNoteService = (id: string) =>
  sequelize.transaction(async (t) => {
    const note = await readNote(id, t);
    const { promo, company, status, note_no, amount, quantity, unit_value, supplier_name, supplier_contact, approved_at, approved_by, pay_by, paid_at, cancelled_at, cancel_reason, issued_by } = note;
    const usages = promo ? await withClaims(promo, await findUsages({ debit_note_id: id }, t), t) : [];
    return {
      id,
      version: versionOf(note),
      note_no,
      status,
      amount,
      quantity,
      unit_value,
      unit: promo && (promo.free_product?.unit ?? promo.products[0]!.unit),
      bought_unit: promo?.products[0]!.unit ?? null,
      goods_name: promo?.free_product?.name ?? null,
      created_at: note.created_at,
      seller: { name: company.company_name, issued_by },
      supplier: { name: supplier_name, contact: supplier_contact },
      type: note.type,
      subject: subjectOf(note),
      promo: promo && { id: promo.id, promo_no: promo.promo_no, name: promo.name, approved_at: promo.approved_at, approved_by: promo.approved_by },
      agreements: agreementsOf(note),
      items: note.items.map(toPriceItem),
      expense: note.expense && { spent_on: note.expense.purchase_date, amount: Number(note.expense.total_amount), max_amount: note.agreement?.max_amount ?? null },
      description: note.description,
      proof_url: note.proof_url,
      purchase_order_id: note.purchase_order_id,
      change_request: pendingChange(note)?.text ?? null,
      approved_at,
      approved_by,
      pay_by,
      paid_at,
      cancelled_at,
      cancel_reason,
      paid_amount: paidAmount(note),
      remaining: remainingAmount(note),
      remaining_quantity: remainingQuantity(note),
      options: await readOptions(note, t),
      payments: note.payments.map(toPayment),
      usages: usages.map(({ id: usage_id, so_no, customer, used_at, received_at, bought_quantity, claim }) => ({ id: usage_id, so_no, customer, used_at, received_at, bought_quantity, amount: claim.amount, quantity: claim.quantity })),
    };
  });

export const getPublicNoteFileService = async (id: string) => buildNoteDocument(await readNote(id));

/** Terkunci, supaya yang dijawab atau dibayar adalah isi yang terakhir */
const lockNote = async (id: string, t: Transaction): Promise<DebitNote> => {
  await readNote(id, t);
  await lockDebitNote(id, t);
  return readNote(id, t);
};

const answer = async (id: string, version: unknown, save: (note: DebitNote, t: Transaction) => Promise<void>) => {
  assertNotFlooding(`debit-note:${id}`);
  await sequelize.transaction(async (t) => {
    const note = await lockNote(id, t);
    if (note.status !== 'proposed') throw new ConflictError(note.approved_at ? 'Debit note ini sudah disetujui' : 'Debit note ini sedang diubah atau sudah dibatalkan. Tunggu kabar berikutnya');
    assertSameVersion(note, version);
    await save(note, t);
  });
};

const payBy = (): string => wibDate(new Date(Date.now() + DAYS_TO_PAY * 24 * 60 * 60 * 1000));

export const approvePublicNoteService = async (id: string, input: AgreementAnswerInput = {}) => {
  const approved_by = requireText(input.name, 'name', 'Nama Anda', 100);
  await answer(id, input.version, async (note, t) => {
    await updateDebitNote(id, { status: 'open', approved_at: new Date(), approved_by, pay_by: payBy(), updated_by: ANSWERED_BY }, t);
    await notifyDebitNote(note, { type: 'DEBIT_NOTE_APPROVED', title: 'Debit note disetujui supplier', message: `${approved_by} dari ${note.supplier_name} menyetujui ${note.note_no}, ${rupiah(note.amount)}. Tinggal menunggu penggantiannya.` }, t);
  });
  await sendNoteDocument(id);
  return getPublicNoteService(id);
};

export const requestNoteChangeService = async (id: string, input: AgreementAnswerInput = {}) => {
  const name = requireText(input.name, 'name', 'Nama Anda', 100);
  const note_text = requireText(input.note, 'note', 'Permintaan Anda', 300);
  if (note_text.length < 3) throw invalid('note', 'Tulis yang ingin diubah');
  await answer(id, input.version, async (note, t) => {
    await updateDebitNote(id, { status: 'revising', history: withChangeRequest(note.history, name, note_text), updated_by: ANSWERED_BY }, t);
    await notifyDebitNote(note, { type: 'DEBIT_NOTE_CHANGE', title: 'Supplier minta debit note diubah', message: `${name} dari ${note.supplier_name} minta ${note.note_no} diubah: ${note_text}` }, t);
  });
  return getPublicNoteService(id);
};

type File = Express.Multer.File | undefined;
type Repayment = Pick<DebitNotePaymentCreationAttributes, 'amount' | 'quantity' | 'purchase_order_id'>;

const readRepayment = async (note: DebitNote, method: RepaymentMethod, input: RepaymentInput, t: Transaction): Promise<Repayment> => {
  if (method === 'goods') {
    if (!(await canRestock(note, t)) || !remainingQuantity(note)) throw new ConflictError('Debit note ini tidak bisa diganti dengan barang. Pilih transfer atau potong tagihan');
    const quantity = parseReplaced(input.quantity, remainingQuantity(note)!, note.promo!.free_product!.unit);
    return { amount: quantity * note.unit_value!, quantity, purchase_order_id: null };
  }
  if (method === 'transfer') return { amount: parseRepaid(input.amount, remainingAmount(note)), quantity: null, purchase_order_id: null };
  const order = (await findSupplierPayables(note, t)).find(({ id }) => id === input.purchase_order_id);
  if (!order) throw invalid('purchase_order_id', 'Pilih tagihan yang dipotong');
  return { amount: parseRepaid(input.amount, Math.min(remainingAmount(note), order.remaining)), quantity: null, purchase_order_id: order.id };
};

const SENT = { transfer: 'sudah transfer', offset: 'memilih potong tagihan', goods: 'mengirim barang pengganti' } as const;

/** Belum mengubah hutang, uang, atau stok apa pun; pihak usaha mencocokkannya dulu */
export const sendRepaymentService = async (id: string, input: RepaymentInput = {}, file: File) => {
  const sent_by = requireText(input.name, 'name', 'Nama Anda', 100);
  const method = parseMethod(input.method);
  const sent_on = parseSentOn(input.sent_on, method);
  // surat jalannya boleh menyusul bersama barangnya
  const proof = file || method !== 'goods' ? parseEvidence(file, 'proof', 'Bukti', 'bukti-klaim') : null;
  assertNotFlooding(`debit-note:${id}`);
  await sequelize.transaction(async (t) => {
    const note = await lockNote(id, t);
    if (note.status !== 'open') throw new ConflictError(note.status === 'paid' ? 'Debit note ini sudah lunas' : 'Debit note ini belum disetujui atau sudah dibatalkan');
    if (waitingPayment(note)) throw new ConflictError('Kiriman sebelumnya masih dicek. Tunggu kabarnya dulu');
    const repayment = await readRepayment(note, method, input, t);
    const author = { created_by: ANSWERED_BY, updated_by: ANSWERED_BY };
    const saved = proof && (await uploadDocumentService(proof, { ...author, user_id: note.owner_id, ref_id: id, ref_type: 'FILE_DEBIT_NOTE' }, t));
    await createRepayment({ debit_note_id: id, method, ...repayment, sent_on, sent_by, proof_url: saved?.file_url ?? null, owner_id: note.owner_id }, t);
    const size = repayment.quantity ? `${formatQuantity(repayment.quantity)} ${note.promo!.free_product!.unit}` : rupiah(repayment.amount);
    await notifyDebitNote(note, { type: 'DEBIT_NOTE_PAYMENT', title: 'Cek penggantian debit note', message: `${sent_by} dari ${note.supplier_name} ${SENT[method]} untuk ${note.note_no}, ${size}. Cek dulu, lalu tekan Setuju.` }, t);
  });
  return getPublicNoteService(id);
};

export const getPublicProofService = async (id: string, usage_id: string) => buildProof(await readNote(id), usage_id);
