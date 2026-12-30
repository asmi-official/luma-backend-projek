import { randomUUID } from 'node:crypto';
import { Op, type Transaction, type WhereOptions } from 'sequelize';
import sequelize from '../../databases';
import { ConflictError, invalid, NotFoundError } from '../../utils/app-error';
import { parseEvidence } from '../../utils/file-signature';
import type { JwtPayload } from '../../utils/jwt';
import { assertUuid } from '../../utils/quantity';
import { assertBranchAccess, branchScope, resolveCompanyCode, resolveOwnerId } from '../access/service';
import { assertSupplyBranch } from '../company/business-type';
import { signerName } from '../delivery-orders/lock';
import { generateSerialNumber } from '../naming-series/service';
import { parseReason } from '../sales-orders/validation';
import { saveOrderFile } from '../purchase-orders/lock';
import { findOverclaimed, withClaims } from '../trade-promo-usages/claim';
import { findUsages } from '../trade-promo-usages/repository';
import { pendingChange, versionOf, withProposal } from '../trade-promos/agreement';
import { OWNER_ROLE } from '../users/model';
import { paidAmount, remainingAmount, remainingQuantity, waitingPayment } from './bill';
import type DebitNote from './model';
import type { DebitNoteStatus, DebitNoteType } from './model';
import { buildProof } from './proof';
import { createDebitNote, DEBIT_NOTE_STAGES, findAllDebitNotes, findDebitNote, lockDebitNote, searchNotes, updateDebitNote } from './repository';
import { costSource } from './sources/cost';
import { priceSource } from './sources/price';
import { promoSource } from './sources/promo';
import type { ClaimContext, ClaimSource, Prepared } from './sources/types';
import { subjectOf } from './subject';
import type { DebitNoteInput, DebitNoteListQuery } from './types';
import { parseNoteType } from './validation';
import { buildNoteDocument, resendNoteDocument, sendNoteDocument } from './whatsapp';

const NOT_FOUND = 'Debit Note tidak ditemukan';

export const readOwnNote = async (id: string, requester: JwtPayload, t: Transaction): Promise<DebitNote> => {
  const owner_id = await resolveOwnerId(requester, t);
  const note = await findDebitNote({ id: assertUuid(id, 'id', 'Debit Note'), owner_id }, t);
  if (!note) throw new NotFoundError(NOT_FOUND);
  await assertBranchAccess(requester, note.company_id, t, NOT_FOUND);
  return note;
};

/** Dikunci lalu dibaca ulang, supaya bukti yang sama tidak disetujui dua kali */
export const lockOwnNote = async (id: string, requester: JwtPayload, t: Transaction): Promise<DebitNote> => {
  await readOwnNote(id, requester, t);
  await lockDebitNote(id, t);
  return readOwnNote(id, requester, t);
};

const STATUS_MESSAGES: Record<DebitNoteStatus, string> = {
  proposed: 'Debit note ini masih menunggu persetujuan supplier',
  revising: 'Supplier minta debit note ini diubah dulu',
  open: 'Debit note ini sudah resmi, jadi isinya terkunci',
  paid: 'Debit note ini sudah lunas',
  cancelled: 'Debit note ini sudah dibatalkan',
};

export const assertNoteStatus = ({ status }: DebitNote, ...allowed: DebitNoteStatus[]): void => {
  if (!allowed.includes(status)) throw new ConflictError(STATUS_MESSAGES[status]);
};

const toView = (note: DebitNote) => {
  const { check_code: _code, last_reminded_on: _reminded, promo, ...row } = note.toJSON() as DebitNote;
  return {
    ...row,
    subject: subjectOf(note),
    promo: promo && { id: promo.id, promo_no: promo.promo_no, name: promo.name, form: promo.form, approved_at: promo.approved_at, approved_by: promo.approved_by, products: promo.products, free_product: promo.free_product },
    version: versionOf(note),
    change_request: pendingChange(note),
    paid_amount: paidAmount(note),
    remaining: remainingAmount(note),
    remaining_quantity: remainingQuantity(note),
    waiting_payment_id: waitingPayment(note)?.id ?? null,
  };
};

export const getDebitNotesService = async (requester: JwtPayload, { stage, company_id, search, ...query }: DebitNoteListQuery, page: number, limit: number) => {
  const type = parseNoteType(query.type);
  const known = DEBIT_NOTE_STAGES.find((option) => option === stage);
  if (stage && !known) throw invalid('stage', `Tahap harus salah satu dari: ${DEBIT_NOTE_STAGES.join(', ')}`);
  return sequelize.transaction(async (t) => {
    const conditions: WhereOptions[] = [await branchScope(requester, await resolveOwnerId(requester, t), company_id, t)];
    if (type) conditions.push({ type });
    if (search?.trim()) conditions.push(searchNotes(search.trim()));
    const { rows, count } = await findAllDebitNotes({ [Op.and]: conditions }, known, page, limit, t);
    return { rows: rows.map(toView), count };
  });
};

export const readNoteView = async (id: string, requester: JwtPayload, t: Transaction) => {
  const note = await readOwnNote(id, requester, t);
  const { promo } = note;
  const usages = promo ? await findUsages({ debit_note_id: id }, t) : [];
  return {
    ...toView(note),
    usages: promo ? await withClaims(promo, usages, t) : [],
    /** SO yang barangnya di-return sesudah diklaim, jadi klaimnya lebih besar dari yang seharusnya */
    returned_orders: promo && note.status !== 'cancelled' ? await findOverclaimed(promo, usages, t) : [],
  };
};

export const getDebitNoteService = (id: string, requester: JwtPayload) => sequelize.transaction((t) => readNoteView(id, requester, t));

const SOURCES: Record<DebitNoteType, ClaimSource> = { promo: promoSource, bonus: promoSource, price: priceSource, cost: costSource };

type File = Express.Multer.File | undefined;

const parseProof = (file: File) => (file ? parseEvidence(file, 'proof', 'Bukti', 'bukti-debit-note') : null);

/** Bukti baru, yang sudah tersimpan, atau lampiran Pengeluarannya */
const saveProof = async ({ proof, saved_proof, note_id, requester }: ClaimContext, { proof_url }: Prepared, t: Transaction): Promise<string | null> =>
  proof ? (await saveOrderFile(proof, note_id, 'FILE_DEBIT_NOTE', requester, t)).url : (saved_proof ?? proof_url ?? null);

export const createDebitNoteService = async (input: DebitNoteInput = {}, file: File, requester: JwtPayload) => {
  const source = SOURCES[parseNoteType(input.type as string | undefined) ?? 'promo'];
  const id = randomUUID();
  const context = { input, proof: parseProof(file), saved_proof: null, note_id: id, requester };
  await sequelize.transaction(async (t) => {
    const prepared = await source.prepare(context, t);
    const { party, claimed, summary, save } = prepared;
    await assertSupplyBranch(party.company_id, t);
    const company_code = await resolveCompanyCode({ user_id: party.owner_id, role: OWNER_ROLE }, t);
    const issued_by = await signerName(requester, t);
    await createDebitNote(
      {
        id,
        note_no: await generateSerialNumber('DEBIT_NOTE', party.owner_id, 'DN', new Date().getFullYear(), company_code, t),
        status: 'proposed',
        ...party,
        ...claimed,
        proof_url: await saveProof(context, prepared, t),
        issued_by,
        history: withProposal([], issued_by, summary),
        created_by: requester.email,
        updated_by: requester.email,
      },
      t
    );
    await save();
  });
  await sendNoteDocument(id);
  return getDebitNoteService(id, requester);
};

const lockProposal = async (id: string, requester: JwtPayload, t: Transaction): Promise<DebitNote> => {
  const note = await lockOwnNote(id, requester, t);
  assertNoteStatus(note, 'proposed', 'revising');
  return note;
};

/** Promo atau PO-nya tetap; yang diubah hanya isinya. Yang dikeluarkan bisa ditagih lagi di debit note lain */
export const reviseDebitNoteService = async (id: string, input: DebitNoteInput = {}, file: File, requester: JwtPayload) => {
  const proof = parseProof(file);
  await sequelize.transaction(async (t) => {
    const { type, trade_promo_id, purchase_order_id, proof_url, history } = await lockProposal(id, requester, t);
    const context = { input: { ...input, trade_promo_id, purchase_order_id }, proof, saved_proof: proof_url, note_id: id, requester };
    const prepared = await SOURCES[type].prepare(context, t);
    const issued_by = await signerName(requester, t);
    await updateDebitNote(
      id,
      { ...prepared.claimed, proof_url: await saveProof(context, prepared, t), status: 'proposed', issued_by, history: withProposal(history, issued_by, prepared.summary), updated_by: requester.email },
      t
    );
    await prepared.save();
  });
  await sendNoteDocument(id);
  return getDebitNoteService(id, requester);
};

export const cancelDebitNoteService = async (id: string, input: { reason?: unknown } | undefined, requester: JwtPayload) => {
  const cancel_reason = parseReason(input?.reason);
  await sequelize.transaction(async (t) => {
    const { type } = await lockProposal(id, requester, t);
    await SOURCES[type].release(id, t);
    await updateDebitNote(id, { status: 'cancelled', cancelled_at: new Date(), cancelled_by: await signerName(requester, t), cancel_reason, updated_by: requester.email }, t);
  });
  await sendNoteDocument(id);
  return getDebitNoteService(id, requester);
};

export const resendDebitNoteService = async (id: string, requester: JwtPayload) => {
  const note = await sequelize.transaction((t) => readOwnNote(id, requester, t));
  if (note.status === 'cancelled') throw new ConflictError(STATUS_MESSAGES.cancelled);
  await resendNoteDocument(id);
  return getDebitNoteService(id, requester);
};

export const getDebitNoteFileService = async (id: string, requester: JwtPayload) => buildNoteDocument(await sequelize.transaction((t) => readOwnNote(id, requester, t)));

export const getDebitNoteProofService = async (id: string, usage_id: string, requester: JwtPayload) => buildProof(await sequelize.transaction((t) => readOwnNote(id, requester, t)), usage_id);
