import type { Transaction } from 'sequelize';
import sequelize from '../../databases';
import { ConflictError, invalid, NotFoundError } from '../../utils/app-error';
import { rupiah } from '../../utils/pdf';
import { isUuid } from '../../utils/quantity';
import { notifyCreditNote } from '../notifications/events';
import { remainingBill } from '../sales-orders/bill';
import { findSalesOrders } from '../sales-orders/repository';
import { requireText } from '../sales-orders/validation';
import { assertNotFlooding, assertSameVersion, pendingChange, versionOf, withChangeRequest } from '../trade-promos/agreement';
import { applyCredit, splitCredit } from './apply';
import { restBalance } from './balance';
import type CreditNote from './model';
import { typeLabel } from './prepare';
import { findCreditNote, lockCreditNotes, updateCreditNote } from './repository';
import type { CustomerAnswerInput } from './types';
import { parseAccount } from './validation';
import { buildCreditDocument, sendCreditDocument } from './whatsapp';

const ANSWERED_BY = 'customer';

const readNote = async (id: string, t?: Transaction): Promise<CreditNote> => {
  const note = isUuid(id) ? await findCreditNote({ id }, t) : null;
  // yang belum diizinkan Owner belum pernah dikirim, jadi tidak terbuka untuk siapa pun
  if (!note || note.status === 'review') throw new NotFoundError('Credit note tidak ditemukan');
  return note;
};

/** Tagihan SO sebelum dan sesudah dipotong, seperti yang akan terjadi kalau customer setuju sekarang */
const previewBill = async (note: CreditNote, t: Transaction) => {
  const order = (await findSalesOrders({ id: note.sales_order_id }, t))[0]!;
  if (note.approved_at) return { before: null, after: remainingBill(order), bill_amount: note.bill_amount, balance_amount: note.balance_amount, transfer_amount: note.transfer_amount };
  const split = splitCredit(note, order);
  return { before: remainingBill(order), after: remainingBill(order) - split.bill_amount, ...split };
};

/** Siapa pun yang punya link-nya bisa membukanya: tanpa id pemilik, email karyawan, dan kode cek */
export const getPublicCreditService = (id: string) =>
  sequelize.transaction(async (t) => {
    const note = await readNote(id, t);
    const bill = await previewBill(note, t);
    return {
      id,
      version: versionOf(note),
      note_no: note.note_no,
      status: note.status,
      type: note.type,
      type_label: typeLabel(note.type),
      amount: note.amount,
      items: note.items,
      description: note.description,
      seller: { name: note.company.company_name, issued_by: note.issued_by },
      customer: { name: note.customer_name, contact: note.contact_name },
      sales_order: { so_no: note.sales_order.so_no, created_at: note.sales_order.created_at },
      bill: { before: bill.before, after: bill.after },
      bill_amount: bill.bill_amount,
      balance_amount: bill.balance_amount,
      transfer_amount: bill.transfer_amount,
      needs_account: !note.approved_at && bill.transfer_amount > 0,
      refund_account: note.refund_account,
      rest_balance: restBalance(note),
      transferred_at: note.transferred_at,
      transfer_proof_url: note.transfer_proof_url,
      change_request: pendingChange(note)?.text ?? null,
      approved_at: note.approved_at,
      approved_by: note.approved_by,
      cancelled_at: note.cancelled_at,
      cancel_reason: note.cancel_reason,
      created_at: note.created_at,
    };
  });

export const getPublicCreditFileService = async (id: string) => buildCreditDocument(await readNote(id));

/** Terkunci, supaya yang dijawab adalah isi yang terakhir */
const answer = async (id: string, version: unknown, save: (note: CreditNote, t: Transaction) => Promise<void>) => {
  assertNotFlooding(`credit-note:${id}`);
  await sequelize.transaction(async (t) => {
    await readNote(id, t);
    await lockCreditNotes([id], t);
    const note = await readNote(id, t);
    if (note.status !== 'proposed') throw new ConflictError(note.approved_at ? 'Credit note ini sudah disetujui' : 'Credit note ini sedang diubah atau sudah dibatalkan. Tunggu kabar berikutnya');
    assertSameVersion(note, version);
    await save(note, t);
  });
};

export const approvePublicCreditService = async (id: string, input: CustomerAnswerInput = {}) => {
  const approved_by = requireText(input.name, 'name', 'Nama Anda', 100);
  await answer(id, input.version, async (note, t) => {
    const result = await applyCredit(note, ANSWERED_BY, t);
    // rekening baru ditanya kalau memang ada uang yang ditransfer, dibaca sesudah tagihannya dihitung ulang
    const refund_account = result.transfer_amount > 0 ? parseAccount(input.account) : null;
    await updateCreditNote(id, { ...result, refund_account, approved_at: new Date(), approved_by, updated_by: ANSWERED_BY }, t);
    const rest = result.transfer_amount > 0 ? `, ${rupiah(result.transfer_amount)} perlu ditransfer ke customer` : result.balance_amount > 0 ? `, ${rupiah(result.balance_amount)} jadi saldo customer` : '';
    await notifyCreditNote(note, { type: 'CREDIT_NOTE_APPROVED', title: 'Credit note disetujui customer', message: `${approved_by} dari ${note.customer_name} menyetujui ${note.note_no}, ${rupiah(note.amount)}${rest}.` }, t);
  });
  await sendCreditDocument(id);
  return getPublicCreditService(id);
};

export const requestCreditChangeService = async (id: string, input: CustomerAnswerInput = {}) => {
  const name = requireText(input.name, 'name', 'Nama Anda', 100);
  const text = requireText(input.note, 'note', 'Permintaan Anda', 300);
  if (text.length < 3) throw invalid('note', 'Tulis yang ingin diubah');
  await answer(id, input.version, async (note, t) => {
    await updateCreditNote(id, { status: 'revising', history: withChangeRequest(note.history, name, text), updated_by: ANSWERED_BY }, t);
    await notifyCreditNote(note, { type: 'CREDIT_NOTE_CHANGE', title: 'Customer minta credit note diubah', message: `${name} dari ${note.customer_name} minta ${note.note_no} diubah: ${text}` }, t);
  });
  return getPublicCreditService(id);
};
