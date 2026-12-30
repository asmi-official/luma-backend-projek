import { randomUUID } from 'node:crypto';
import { Op, type Transaction, type WhereOptions } from 'sequelize';
import sequelize from '../../databases';
import { ConflictError, invalid, NotFoundError } from '../../utils/app-error';
import type { JwtPayload } from '../../utils/jwt';
import { rupiah } from '../../utils/pdf';
import { assertUuid, formatQuantity } from '../../utils/quantity';
import { wibDate } from '../../utils/time';
import { assertBranchAccess, branchScope, resolveCompanyCode, resolveOwnerId } from '../access/service';
import { signerName } from '../delivery-orders/lock';
import { generateSerialNumber } from '../naming-series/service';
import { parseReason } from '../sales-orders/validation';
import { findOverclaimed, withClaims, type UsageView } from '../trade-promo-usages/claim';
import { attachUsages, findUsages, releaseUsages } from '../trade-promo-usages/repository';
import { pendingChange, versionOf, withProposal } from '../trade-promos/agreement';
import type TradePromo from '../trade-promos/model';
import { lockOwnPromo } from '../trade-promos/service';
import { OWNER_ROLE } from '../users/model';
import { paidAmount, remainingAmount, remainingQuantity, waitingPayment } from './bill';
import type DebitNote from './model';
import type { DebitNoteStatus } from './model';
import { buildProof } from './proof';
import { createDebitNote, DEBIT_NOTE_STAGES, findAllDebitNotes, findDebitNote, lockDebitNote, searchNotes, updateDebitNote } from './repository';
import type { DebitNoteInput, DebitNoteListQuery } from './types';
import { buildNoteDocument, resendNoteDocument, sendNoteDocument } from './whatsapp';

const NOT_FOUND = 'Debit Note tidak ditemukan';
const MAX_ORDERS = 500;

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
  const { id, promo_no, name, form, approved_at, approved_by, products, free_product } = promo;
  return {
    ...row,
    promo: { id, promo_no, name, form, approved_at, approved_by, products, free_product },
    version: versionOf(note),
    change_request: pendingChange(note),
    paid_amount: paidAmount(note),
    remaining: remainingAmount(note),
    remaining_quantity: remainingQuantity(note),
    waiting_payment_id: waitingPayment(note)?.id ?? null,
  };
};

export const getDebitNotesService = async (requester: JwtPayload, { stage, company_id, search }: DebitNoteListQuery, page: number, limit: number) => {
  const known = DEBIT_NOTE_STAGES.find((option) => option === stage);
  if (stage && !known) throw invalid('stage', `Tahap harus salah satu dari: ${DEBIT_NOTE_STAGES.join(', ')}`);
  return sequelize.transaction(async (t) => {
    const conditions: WhereOptions[] = [await branchScope(requester, await resolveOwnerId(requester, t), company_id, t)];
    if (search?.trim()) conditions.push(searchNotes(search.trim()));
    const { rows, count } = await findAllDebitNotes({ [Op.and]: conditions }, known, page, limit, t);
    return { rows: rows.map(toView), count };
  });
};

export const readNoteView = async (id: string, requester: JwtPayload, t: Transaction) => {
  const note = await readOwnNote(id, requester, t);
  const usages = await findUsages({ debit_note_id: id }, t);
  return {
    ...toView(note),
    usages: await withClaims(note.promo, usages, t),
    /** SO yang barangnya di-return sesudah diklaim, jadi klaimnya lebih besar dari yang seharusnya */
    returned_orders: note.status === 'cancelled' ? [] : await findOverclaimed(note.promo, usages, t),
  };
};

export const getDebitNoteService = (id: string, requester: JwtPayload) => sequelize.transaction((t) => readNoteView(id, requester, t));

const parseUsageIds = (value: unknown): string[] => {
  if (!Array.isArray(value) || value.length === 0) throw invalid('usage_ids', 'Pilih Sales Order yang diklaim minimal 1');
  if (value.length > MAX_ORDERS) throw invalid('usage_ids', `Maksimal ${MAX_ORDERS} Sales Order per debit note`);
  return [...new Set(value.map((id, i) => assertUuid(id, `usage_ids[${i}]`, 'Sales Order').toLowerCase()))];
};

const assertClaimable = (promo: TradePromo): void => {
  if (promo.funded_by !== 'supplier') throw new ConflictError('Promo ini ditanggung sendiri, jadi tidak ada yang diklaim');
  if (!promo.approved_at) throw new ConflictError('Promo ini belum disetujui supplier');
  if (promo.claim_until! < wibDate(new Date())) throw new ConflictError('Batas klaim promo ini sudah lewat');
};

const REASONS: Partial<Record<UsageView['claim']['state'], string>> = {
  claimed: 'sudah masuk debit note lain',
  undelivered: 'barangnya belum diterima semua',
  returning: 'return-nya belum selesai',
  empty: 'tidak ada lagi yang bisa diklaim',
  cancelled: 'sudah batal',
};

/** Jumlahnya selalu dihitung server dari barang yang diterima customer dikurangi return */
const readClaims = async (promo: TradePromo, ids: string[], t: Transaction): Promise<UsageView[]> => {
  const usages = await withClaims(promo, await findUsages({ trade_promo_id: promo.id, id: ids }, t), t);
  if (usages.length !== ids.length) throw invalid('usage_ids', 'Ada Sales Order yang tidak memakai promo ini');
  const blocked = usages.find(({ claim }) => claim.state !== 'ready');
  if (blocked) throw new ConflictError(`${blocked.so_no} ${REASONS[blocked.claim.state]}`);
  return usages;
};

const sumClaims = (promo: TradePromo, usages: UsageView[]) => {
  const quantity = usages.reduce((sum, { claim }) => sum + claim.quantity, 0);
  return {
    amount: usages.reduce((sum, { claim }) => sum + claim.amount, 0),
    ...(promo.form === 'goods' ? { quantity, unit_value: promo.value } : { quantity: null, unit_value: null }),
  };
};

const describeClaim = (promo: TradePromo, { amount, quantity }: { amount: number; quantity: number | null }, orders: number): string =>
  `${quantity === null ? rupiah(amount) : `${formatQuantity(quantity)} ${promo.free_product!.unit}`} dari ${orders} Sales Order`;

const toClaimed = (usages: UsageView[]) => usages.map(({ id, claim: { amount, quantity } }) => ({ id, amount, quantity }));

export const createDebitNoteService = async (input: DebitNoteInput = {}, requester: JwtPayload) => {
  const promo_id = assertUuid(input.trade_promo_id, 'trade_promo_id', 'Promo');
  const usage_ids = parseUsageIds(input.usage_ids);
  const id = randomUUID();
  await sequelize.transaction(async (t) => {
    const promo = await lockOwnPromo(promo_id, requester, t);
    assertClaimable(promo);
    const usages = await readClaims(promo, usage_ids, t);
    const { owner_id, company_id, supplier_id, supplier_name, supplier_contact, supplier_phone } = promo;
    const company_code = await resolveCompanyCode({ user_id: owner_id, role: OWNER_ROLE }, t);
    const issued_by = await signerName(requester, t);
    const total = sumClaims(promo, usages);
    await createDebitNote(
      {
        id,
        note_no: await generateSerialNumber('DEBIT_NOTE', owner_id, 'DN', new Date().getFullYear(), company_code, t),
        status: 'proposed',
        trade_promo_id: promo.id,
        supplier_id: supplier_id!,
        supplier_name: supplier_name!,
        supplier_contact: supplier_contact!,
        supplier_phone: supplier_phone!,
        ...total,
        issued_by,
        history: withProposal([], issued_by, describeClaim(promo, total, usages.length)),
        company_id,
        owner_id,
        created_by: requester.email,
        updated_by: requester.email,
      },
      t
    );
    await attachUsages(id, toClaimed(usages), t);
  });
  await sendNoteDocument(id);
  return getDebitNoteService(id, requester);
};

/** Promonya ikut dikunci lebih dulu, urutannya sama dengan membuat debit note */
const lockProposal = async (id: string, requester: JwtPayload, t: Transaction): Promise<{ note: DebitNote; promo: TradePromo }> => {
  const { trade_promo_id } = await readOwnNote(id, requester, t);
  const promo = await lockOwnPromo(trade_promo_id, requester, t);
  const note = await lockOwnNote(id, requester, t);
  assertNoteStatus(note, 'proposed', 'revising');
  return { note, promo };
};

/** SO yang dikeluarkan bisa diklaim lagi di debit note lain */
export const reviseDebitNoteService = async (id: string, input: DebitNoteInput = {}, requester: JwtPayload) => {
  const usage_ids = parseUsageIds(input.usage_ids);
  await sequelize.transaction(async (t) => {
    const { note, promo } = await lockProposal(id, requester, t);
    await releaseUsages(id, t);
    const usages = await readClaims(promo, usage_ids, t);
    const issued_by = await signerName(requester, t);
    const total = sumClaims(promo, usages);
    await attachUsages(id, toClaimed(usages), t);
    await updateDebitNote(id, { ...total, status: 'proposed', issued_by, history: withProposal(note.history, issued_by, describeClaim(promo, total, usages.length)), updated_by: requester.email }, t);
  });
  await sendNoteDocument(id);
  return getDebitNoteService(id, requester);
};

export const cancelDebitNoteService = async (id: string, input: { reason?: unknown } | undefined, requester: JwtPayload) => {
  const cancel_reason = parseReason(input?.reason);
  await sequelize.transaction(async (t) => {
    await lockProposal(id, requester, t);
    await releaseUsages(id, t);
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
