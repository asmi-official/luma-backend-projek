import { randomUUID } from 'node:crypto';
import { Op, type Transaction, type WhereOptions } from 'sequelize';
import sequelize from '../../databases';
import { ConflictError, ForbiddenError, NotFoundError } from '../../utils/app-error';
import { parseEvidence } from '../../utils/file-signature';
import type { JwtPayload } from '../../utils/jwt';
import { rupiah } from '../../utils/pdf';
import { assertUuid } from '../../utils/quantity';
import { assertBranchAccess, branchScope, resolveCompanyCode, resolveOwnerId } from '../access/service';
import { assertSupplyBranch } from '../company/business-type';
import { signerName } from '../delivery-orders/lock';
import { generateSerialNumber } from '../naming-series/service';
import { notifyCreditNote } from '../notifications/events';
import { saveOrderFile } from '../purchase-orders/lock';
import { parseReason } from '../sales-orders/validation';
import { pendingChange, versionOf, withProposal } from '../trade-promos/agreement';
import { OWNER_ROLE } from '../users/model';
import { findCustomerBalances, restBalance, toBalanceView, usedBalance } from './balance';
import type CreditNote from './model';
import type { CreditNoteStatus } from './model';
import { prepareNote } from './prepare';
import { createCreditNote, findAllCreditNotes, findCreditNote, lockCreditNotes, searchCreditNotes, updateCreditNote } from './repository';
import type { BalanceQuery, CreditNoteInput, CreditNoteListQuery } from './types';
import { parseCreditStage, parseTypeFilter } from './validation';
import { buildCreditDocument, resendCreditDocument, sendCreditDocument } from './whatsapp';

const NOT_FOUND = 'Credit note tidak ditemukan';

export const readOwnCredit = async (id: string, requester: JwtPayload, t: Transaction): Promise<CreditNote> => {
  const owner_id = await resolveOwnerId(requester, t);
  const note = await findCreditNote({ id: assertUuid(id, 'id', 'Credit note'), owner_id }, t);
  if (!note) throw new NotFoundError(NOT_FOUND);
  await assertBranchAccess(requester, note.company_id, t, NOT_FOUND);
  return note;
};

const lockOwnCredit = async (id: string, requester: JwtPayload, t: Transaction): Promise<CreditNote> => {
  await readOwnCredit(id, requester, t);
  await lockCreditNotes([id], t);
  return readOwnCredit(id, requester, t);
};

const STATUS_MESSAGES: Record<CreditNoteStatus, string> = {
  review: 'Credit note ini masih menunggu izin Owner',
  proposed: 'Credit note ini masih menunggu persetujuan customer',
  revising: 'Customer minta credit note ini diubah dulu',
  transfer: 'Credit note ini sudah disetujui customer, jadi isinya terkunci',
  balance: 'Credit note ini sudah disetujui customer, jadi isinya terkunci',
  done: 'Credit note ini sudah selesai, jadi isinya terkunci',
  cancelled: 'Credit note ini sudah dibatalkan',
};

const assertStatus = ({ status }: CreditNote, ...allowed: CreditNoteStatus[]): void => {
  if (!allowed.includes(status)) throw new ConflictError(STATUS_MESSAGES[status]);
};

/** Owner, atau x-api-key buatannya. Karyawan membuat credit note yang harus diizinkan Owner dulu, karena uangnya keluar */
const isOwner = ({ role, api_access }: JwtPayload): boolean => role === OWNER_ROLE || !!api_access;

const toView = (note: CreditNote) => {
  const { check_code: _code, ...row } = note.toJSON() as CreditNote;
  return { ...row, version: versionOf(note), change_request: pendingChange(note), used_balance: usedBalance(note), rest_balance: restBalance(note) };
};

export const getCreditNotesService = async (requester: JwtPayload, { stage, company_id, search, type }: CreditNoteListQuery, page: number, limit: number) => {
  const [known, kind] = [parseCreditStage(stage), parseTypeFilter(type)];
  return sequelize.transaction(async (t) => {
    const conditions: WhereOptions[] = [await branchScope(requester, await resolveOwnerId(requester, t), company_id, t)];
    if (kind) conditions.push({ type: kind });
    if (search?.trim()) conditions.push(searchCreditNotes(search.trim()));
    const { rows, count } = await findAllCreditNotes({ [Op.and]: conditions }, known, page, limit, t);
    return { rows: rows.map(toView), count };
  });
};

export const getCreditNoteService = (id: string, requester: JwtPayload) => sequelize.transaction(async (t) => toView(await readOwnCredit(id, requester, t)));

/** Saldo customer untuk Buat SO dan Terima Pesanan, di cabang SO itu */
export const getCustomerBalancesService = async (requester: JwtPayload, { company_id, customer_phone }: BalanceQuery) =>
  sequelize.transaction(async (t) => {
    const owner_id = await resolveOwnerId(requester, t);
    const branch = assertUuid(company_id, 'company_id', 'Cabang');
    await assertBranchAccess(requester, branch, t);
    if (!customer_phone?.trim()) return [];
    return (await findCustomerBalances({ owner_id, company_id: branch, customer_phone: customer_phone.trim() }, t)).map(toBalanceView);
  });

const notifyReview = (note: { id: string; company_id: string; owner_id: string; note_no: string; amount: number }, issued_by: string, t: Transaction) =>
  notifyCreditNote(note, { type: 'CREDIT_NOTE_REVIEW', title: 'Credit note menunggu izin', message: `${issued_by} membuat ${note.note_no}, potongan ${rupiah(note.amount)}. Izinkan supaya terkirim ke customer.` }, t);

export const createCreditNoteService = async (input: CreditNoteInput = {}, requester: JwtPayload) => {
  const id = randomUUID();
  const needsOwner = !isOwner(requester);
  await sequelize.transaction(async (t) => {
    const { order, content, summary } = await prepareNote(input, null, null, requester, t);
    await assertSupplyBranch(order.company_id, t);
    const company_code = await resolveCompanyCode({ user_id: order.owner_id, role: OWNER_ROLE }, t);
    const issued_by = await signerName(requester, t);
    const note_no = await generateSerialNumber('CREDIT_NOTE', order.owner_id, 'CN', new Date().getFullYear(), company_code, t);
    const { owner_id, company_id } = order;
    await createCreditNote(
      {
        id,
        note_no,
        status: needsOwner ? 'review' : 'proposed',
        sales_order_id: order.id,
        customer_name: order.buyer_name,
        contact_name: order.contact_name,
        customer_phone: order.contact_phone,
        ...content,
        issued_by,
        history: withProposal([], issued_by, summary),
        ...(!needsOwner && { allowed_at: new Date(), allowed_by: issued_by }),
        company_id,
        owner_id,
        created_by: requester.email,
        updated_by: requester.email,
      },
      t
    );
    if (needsOwner) await notifyReview({ id, company_id, owner_id, note_no, amount: content.amount }, issued_by, t);
  });
  if (!needsOwner) await sendCreditDocument(id);
  return getCreditNoteService(id, requester);
};

/** SO-nya tetap; yang diubah isinya. Diubah karyawan, Owner mengizinkan lagi */
export const reviseCreditNoteService = async (id: string, input: CreditNoteInput = {}, requester: JwtPayload) => {
  const needsOwner = !isOwner(requester);
  await sequelize.transaction(async (t) => {
    const note = await lockOwnCredit(id, requester, t);
    assertStatus(note, 'review', 'proposed', 'revising');
    const { content, summary } = await prepareNote({ ...input, sales_order_id: note.sales_order_id }, input.type === undefined ? note.type : null, id, requester, t);
    const issued_by = await signerName(requester, t);
    const allowed = needsOwner ? { status: 'review' as const, allowed_at: null, allowed_by: null } : { status: 'proposed' as const, allowed_at: new Date(), allowed_by: issued_by };
    await updateCreditNote(id, { ...content, ...allowed, issued_by, history: withProposal(note.history, issued_by, summary), updated_by: requester.email }, t);
    if (needsOwner) await notifyReview({ ...note.get({ plain: true }), amount: content.amount }, issued_by, t);
  });
  if (!needsOwner) await sendCreditDocument(id);
  return getCreditNoteService(id, requester);
};

/** Owner mengizinkan credit note buatan karyawan, lalu terkirim ke customer */
export const allowCreditNoteService = async (id: string, requester: JwtPayload) => {
  if (!isOwner(requester)) throw new ForbiddenError('Hanya Owner yang dapat mengizinkan credit note');
  await sequelize.transaction(async (t) => {
    assertStatus(await lockOwnCredit(id, requester, t), 'review');
    await updateCreditNote(id, { status: 'proposed', allowed_at: new Date(), allowed_by: await signerName(requester, t), updated_by: requester.email }, t);
  });
  await sendCreditDocument(id);
  return getCreditNoteService(id, requester);
};

/** Yang sudah disetujui customer terkunci, karena tagihan atau saldonya sudah berubah */
export const cancelCreditNoteService = async (id: string, input: { reason?: unknown } | undefined, requester: JwtPayload) => {
  const cancel_reason = parseReason(input?.reason);
  let wasSent = false;
  await sequelize.transaction(async (t) => {
    const note = await lockOwnCredit(id, requester, t);
    assertStatus(note, 'review', 'proposed', 'revising');
    wasSent = note.status !== 'review';
    await updateCreditNote(id, { status: 'cancelled', cancelled_at: new Date(), cancelled_by: await signerName(requester, t), cancel_reason, updated_by: requester.email }, t);
  });
  if (wasSent) await sendCreditDocument(id);
  return getCreditNoteService(id, requester);
};

type File = Express.Multer.File | undefined;

/** Uangnya sudah ditransfer ke rekening yang diisi customer. Luma tidak mengirim uang, hanya mencatat buktinya */
export const recordTransferService = async (id: string, file: File, requester: JwtPayload) => {
  const proof = parseEvidence(file, 'proof', 'Bukti transfer', 'bukti-credit-note');
  await sequelize.transaction(async (t) => {
    assertStatus(await lockOwnCredit(id, requester, t), 'transfer');
    const { url } = await saveOrderFile(proof, id, 'FILE_CREDIT_NOTE', requester, t);
    await updateCreditNote(id, { status: 'done', transfer_proof_url: url, transferred_at: new Date(), transferred_by: await signerName(requester, t), updated_by: requester.email }, t);
  });
  await sendCreditDocument(id);
  return getCreditNoteService(id, requester);
};

export const resendCreditNoteService = async (id: string, requester: JwtPayload) => {
  const note = await sequelize.transaction((t) => readOwnCredit(id, requester, t));
  if (note.status === 'review') throw new ConflictError(STATUS_MESSAGES.review);
  await resendCreditDocument(id);
  return getCreditNoteService(id, requester);
};

export const getCreditNoteFileService = async (id: string, requester: JwtPayload) => buildCreditDocument(await sequelize.transaction((t) => readOwnCredit(id, requester, t)));
