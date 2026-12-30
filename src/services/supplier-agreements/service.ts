import { randomUUID } from 'node:crypto';
import type { Transaction } from 'sequelize';
import sequelize from '../../databases';
import { ConflictError, invalid, NotFoundError } from '../../utils/app-error';
import { parseEvidence } from '../../utils/file-signature';
import type { JwtPayload } from '../../utils/jwt';
import { assertUuid } from '../../utils/quantity';
import { assertBranchAccess, resolveBranch, resolveCompanyCode, resolveOwnerId } from '../access/service';
import { assertSupplyBranch } from '../company/business-type';
import { signerName } from '../delivery-orders/lock';
import { findKnownMaterials } from '../inventory/repository';
import { findUnits } from '../inventory/service';
import { generateSerialNumber } from '../naming-series/service';
import { saveOrderFile } from '../purchase-orders/lock';
import { parseReason } from '../sales-orders/validation';
import { findBranchSupplier } from '../suppliers/repository';
import { pendingChange, versionOf, withProposal } from '../trade-promos/agreement';
import { periodOf } from '../trade-promos/describe';
import { OWNER_ROLE } from '../users/model';
import { describeAgreement, titleOf } from './describe';
import type SupplierAgreement from './model';
import type { AgreedPrice, AgreementStatus } from './model';
import { createAgreement, findAgreement, findCurrentPrices, lockAgreement, updateAgreement } from './repository';
import type { SupplierAgreementInput } from './types';
import { parseAgreement, type ParsedAgreement, type ParsedPrice } from './validation';
import { buildAgreementDocument, resendAgreementDocument, sendAgreementDocument } from './whatsapp';

type File = Express.Multer.File | undefined;

const NOT_FOUND = 'Kesepakatan tidak ditemukan';
const SERIES = { price: { type: 'SUPPLIER_PRICE', prefix: 'HRG' }, cost: { type: 'SUPPLIER_COST', prefix: 'BYA' } } as const;

const readOwn = async (id: string, requester: JwtPayload, t: Transaction): Promise<SupplierAgreement> => {
  const owner_id = await resolveOwnerId(requester, t);
  const agreement = await findAgreement({ id: assertUuid(id, 'id', 'Kesepakatan'), owner_id }, t);
  if (!agreement) throw new NotFoundError(NOT_FOUND);
  await assertBranchAccess(requester, agreement.company_id, t, NOT_FOUND);
  return agreement;
};

/** Dikunci lalu dibaca ulang, supaya jawaban supplier yang baru masuk ikut terbaca */
const lockOwn = async (id: string, requester: JwtPayload, t: Transaction): Promise<SupplierAgreement> => {
  await readOwn(id, requester, t);
  await lockAgreement(id, t);
  return readOwn(id, requester, t);
};

const toView = (agreement: SupplierAgreement) => {
  const { check_code: _code, owner_id: _owner, ...row } = agreement.toJSON() as SupplierAgreement;
  return {
    ...row,
    title: titleOf(agreement),
    period: agreement.status === 'active' ? periodOf(agreement) : null,
    change_request: pendingChange(agreement),
    version: versionOf(agreement),
  };
};

export const getAgreementService = (id: string, requester: JwtPayload) => sequelize.transaction(async (t) => toView(await readOwn(id, requester, t)));

/** Barang yang sudah dikenal memakai satuan yang tersimpan, supaya cocok dengan baris PO-nya */
const resolvePrices = async (prices: ParsedPrice[], company_id: string, t: Transaction): Promise<AgreedPrice[]> => {
  const names = prices.map(({ name }) => name.toLowerCase());
  const known = new Map((await findKnownMaterials(company_id, { names, limit: names.length }, t)).map((material) => [material.name.toLowerCase(), material]));
  const units = await findUnits(prices.flatMap(({ unit_id }) => (unit_id ? [unit_id] : [])), t);
  return prices.map(({ name, unit_id, ...price }, i) => {
    const material = known.get(name.toLowerCase());
    if (material && unit_id && unit_id !== material.unit_id) throw invalid(`prices[${i}].name`, `${material.name} sudah ada dengan satuan ${material.unit}. Pilih dari daftar barang`);
    const unit = unit_id ? units.get(unit_id) : undefined;
    if (!material && !unit) throw invalid(`prices[${i}].unit_id`, 'Barang baru wajib diisi satuannya');
    const stock = material ? { name: material.name, unit_id: material.unit_id, unit: material.unit } : { name, unit_id: unit!.id, unit: unit!.value_param };
    if (price.pack_unit?.toLowerCase() === stock.unit.toLowerCase()) throw invalid(`prices[${i}].pack_unit`, 'Satuan besar harus berbeda dari satuannya');
    return { ...stock, ...price };
  });
};

type Target = { id: string; company_id: string; history: SupplierAgreement['history']; proof_url: string | null };

const buildFields = async (parsed: ParsedAgreement, target: Target, { as_draft }: SupplierAgreementInput, file: File, requester: JwtPayload, t: Transaction) => {
  const supplier = await findBranchSupplier(parsed.supplier_id, target.company_id, t);
  const prices = parsed.prices && (await resolvePrices(parsed.prices, target.company_id, t));
  const proof = file ? parseEvidence(file, 'proof', 'Bukti', 'bukti-kesepakatan') : null;
  const terms = { ...parsed, prices };
  const isDraft = as_draft === true || as_draft === 'true';
  return {
    ...terms,
    ...supplier,
    status: (isDraft ? 'draft' : 'proposed') as AgreementStatus,
    history: isDraft ? target.history : withProposal(target.history, await signerName(requester, t), describeAgreement(terms)),
    proof_url: proof ? (await saveOrderFile(proof, target.id, 'FILE_SUPPLIER_AGREEMENT', requester, t)).url : target.proof_url,
    updated_by: requester.email,
  };
};

export const createAgreementService = async (input: SupplierAgreementInput = {}, file: File, requester: JwtPayload) => {
  const parsed = parseAgreement(input);
  const id = randomUUID();
  const status = await sequelize.transaction(async (t) => {
    const owner_id = await resolveOwnerId(requester, t);
    const { id: company_id } = await resolveBranch(requester, owner_id, input.company_id, t);
    await assertSupplyBranch(company_id, t);
    const fields = await buildFields(parsed, { id, company_id, history: [], proof_url: null }, input, file, requester, t);
    const company_code = await resolveCompanyCode({ user_id: owner_id, role: OWNER_ROLE }, t);
    const { type, prefix } = SERIES[parsed.kind];
    const agreement_no = await generateSerialNumber(type, owner_id, prefix, new Date().getFullYear(), company_code, t);
    await createAgreement({ id, agreement_no, company_id, owner_id, created_by: requester.email, ...fields }, t);
    return fields.status;
  });
  if (status === 'proposed') await sendAgreementDocument(id);
  return getAgreementService(id, requester);
};

const LOCKED: Partial<Record<AgreementStatus, string>> = {
  active: 'Kesepakatan ini sudah resmi, jadi isinya terkunci. Buat yang baru kalau ada yang berubah',
  stopped: 'Kesepakatan ini sudah dihentikan',
  cancelled: 'Kesepakatan ini sudah dibatalkan',
};

const assertOpen = ({ status }: SupplierAgreement): void => {
  const message = LOCKED[status];
  if (message) throw new ConflictError(message);
};

export const reviseAgreementService = async (id: string, input: SupplierAgreementInput = {}, file: File, requester: JwtPayload) => {
  const parsed = parseAgreement(input);
  const status = await sequelize.transaction(async (t) => {
    const agreement = await lockOwn(id, requester, t);
    assertOpen(agreement);
    if (agreement.kind !== parsed.kind) throw invalid('kind', 'Jenis kesepakatannya tidak bisa diganti');
    const fields = await buildFields(parsed, agreement, input, file, requester, t);
    await updateAgreement(id, fields, t);
    return fields.status;
  });
  if (status === 'proposed') await sendAgreementDocument(id);
  return getAgreementService(id, requester);
};

/** Yang belum resmi batal; yang sudah resmi berhenti untuk PO dan pengeluaran berikutnya */
export const stopAgreementService = async (id: string, input: { reason?: unknown } | undefined, requester: JwtPayload) => {
  const stop_reason = parseReason(input?.reason);
  const wasActive = await sequelize.transaction(async (t) => {
    const agreement = await lockOwn(id, requester, t);
    const isActive = agreement.status === 'active';
    if (!isActive) assertOpen(agreement);
    await updateAgreement(id, { status: isActive ? 'stopped' : 'cancelled', stopped_at: new Date(), stopped_by: await signerName(requester, t), stop_reason, updated_by: requester.email }, t);
    return isActive;
  });
  if (wasActive) await sendAgreementDocument(id);
  return getAgreementService(id, requester);
};

export const resendAgreementService = async (id: string, requester: JwtPayload) => {
  const { status } = await getAgreementService(id, requester);
  if (status === 'draft' || status === 'cancelled') throw new ConflictError('Kesepakatan ini belum dikirim atau sudah batal');
  await resendAgreementDocument(id);
  return getAgreementService(id, requester);
};

export const getAgreementFileService = async (id: string, requester: JwtPayload) => buildAgreementDocument(await sequelize.transaction((t) => readOwn(id, requester, t)));

/** Untuk form PO: harga yang terisi sendiri dan peringatan kalau yang diketik lebih mahal */
export const getCurrentPricesService = (requester: JwtPayload, { company_id, supplier_id }: { company_id?: string; supplier_id?: string }) =>
  sequelize.transaction(async (t) => {
    const branch = await resolveBranch(requester, await resolveOwnerId(requester, t), assertUuid(company_id, 'company_id', 'Cabang'), t);
    return findCurrentPrices(branch.id, assertUuid(supplier_id, 'supplier_id', 'Supplier'), t);
  });
