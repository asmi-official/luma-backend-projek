import { supplierHasAgreement } from '../supplier-agreements/repository';
import { supplierHasPromo } from '../trade-promos/repository';
import { Op, type Transaction, type WhereOptions } from 'sequelize';
import { assertBranchAccess, branchCondition, resolveBranch, resolveOwnerId, type Requester } from '../access/service';
import { parseBankAccount } from '../company/bank-account';
import type Company from '../company/model';
import { generateCompanyCode } from '../company/service';
import { supplierHasOrder } from '../purchase-orders/repository';
import { parsePhone } from '../transactions/validation';
import { ConflictError, invalid, NotFoundError } from '../../utils/app-error';
import { assertUuid } from '../../utils/quantity';
import { createSupplier, deleteSupplier, findSupplierById, findSupplierByName, findSuppliers, updateSupplier } from './repository';
import type { SupplierInput } from './types';

type Actor = Requester & { email: string };

const NOT_FOUND = 'Supplier tidak ditemukan';
const MAX_NAME = 150;
const MAX_ADDRESS = 500;
const MAX_EMAIL = 255;

/** Kolom companies yang khusus cabang (kode, pajak, jam buka) tidak ikut dikirim */
const toSupplier = (row: Company) => ({
  id: row.id,
  name: row.company_name,
  contact_name: row.contact_name,
  phone: row.phone,
  email: row.email,
  address: row.address,
  bank_name: row.bank_name,
  bank_account_no: row.bank_account_no,
  bank_account_name: row.bank_account_name,
  active: row.active,
  company_id: row.header_id,
  created_at: row.created_at,
  updated_at: row.updated_at,
});

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

const requiredText = (value: unknown, field: string, label: string, max: number): string => {
  const result = text(value);
  if (!result) throw invalid(field, `${label} wajib diisi`);
  if (result.length > max) throw invalid(field, `${label} maksimal ${max} karakter`);
  return result;
};

const parseEmail = (value: unknown): string | null => {
  const email = text(value);
  if (!email) return null;
  if (email.length > MAX_EMAIL || !/^\S+@\S+\.\S+$/.test(email)) throw invalid('email', 'Format email tidak valid');
  return email;
};

const parseActive = (value: unknown): boolean => {
  if (value === undefined) return true;
  if (typeof value !== 'boolean') throw invalid('active', 'Status supplier harus aktif atau nonaktif');
  return value;
};

/** Selain email semuanya wajib, supaya PO jelas ditujukan ke siapa dan dibayar ke rekening mana */
const parseSupplier = (input: SupplierInput) => ({
  company_name: requiredText(input.name, 'name', 'Nama supplier', MAX_NAME),
  contact_name: requiredText(input.contact_name, 'contact_name', 'Nama penanggung jawab', MAX_NAME),
  phone: parsePhone(input.phone, 'phone', 'Nomor WhatsApp'),
  email: parseEmail(input.email),
  address: requiredText(input.address, 'address', 'Alamat', MAX_ADDRESS),
  ...parseBankAccount(input, { required: true }),
  active: parseActive(input.active),
});

const assertNameFree = async (branch_id: string, name: string, t: Transaction, id?: string): Promise<void> => {
  const existing = await findSupplierByName(branch_id, name, t);
  if (existing && existing.id !== id) throw invalid('name', 'Supplier dengan nama ini sudah ada di cabang ini');
};

const findOwnSupplier = async (id: string, requester: Requester, t: Transaction): Promise<Company> => {
  const owner_id = await resolveOwnerId(requester, t);
  const supplier = await findSupplierById(assertUuid(id, 'id', 'ID supplier'), t);
  if (!supplier || supplier.owner_id !== owner_id) throw new NotFoundError(NOT_FOUND);
  await assertBranchAccess(requester, supplier.header_id, t, NOT_FOUND);
  return supplier;
};

export const createSupplierService = async (input: SupplierInput, requester: Actor, t: Transaction) => {
  const values = parseSupplier(input);
  const owner_id = await resolveOwnerId(requester, t);
  const branch = await resolveBranch(requester, owner_id, input.company_id as string | undefined, t);
  await assertNameFree(branch.id, values.company_name, t);

  const supplier = await createSupplier(
    {
      ...values,
      company_code: await generateCompanyCode(t),
      // jenis usaha wajib diisi di companies, tetapi tidak dipakai untuk supplier
      business_type_id: branch.business_type_id,
      header_id: branch.id,
      owner_id,
      user_id: requester.user_id,
      created_by: requester.email,
      updated_by: requester.email,
    },
    t
  );
  return toSupplier(supplier);
};

type SupplierQuery = { company_id?: string; search?: string; active?: string; page: number; limit: number };

export const getSuppliersService = async ({ company_id, search, active, page, limit }: SupplierQuery, requester: Requester, t: Transaction) => {
  const conditions: WhereOptions[] = [{ owner_id: await resolveOwnerId(requester, t) }, await branchCondition(requester, 'header_id', t)];
  if (company_id) conditions.push({ header_id: assertUuid(company_id, 'company_id', 'Cabang') });
  if (active) conditions.push({ active: active === 'true' });

  const keyword = search?.trim();
  if (keyword) {
    const like = { [Op.iLike]: `%${keyword}%` };
    conditions.push({ [Op.or]: [{ company_name: like }, { contact_name: like }, { phone: like }, { email: like }, { address: like }] });
  }

  const { rows, count } = await findSuppliers({ [Op.and]: conditions }, page, limit, t);
  return { rows: rows.map(toSupplier), count };
};

export const getSupplierByIdService = async (id: string, requester: Requester, t: Transaction) =>
  toSupplier(await findOwnSupplier(id, requester, t));

export const updateSupplierService = async (id: string, input: SupplierInput, requester: Actor, t: Transaction) => {
  const supplier = await findOwnSupplier(id, requester, t);
  // isian yang tidak dikirim tetap seperti yang tersimpan
  const values = parseSupplier({ ...toSupplier(supplier), ...input });
  await assertNameFree(supplier.header_id!, values.company_name, t, id);

  await updateSupplier(id, { ...values, updated_by: requester.email }, t);
  return getSupplierByIdService(id, requester, t);
};

export const deleteSupplierService = async (id: string, requester: Actor, t: Transaction): Promise<void> => {
  await findOwnSupplier(id, requester, t);
  if (await supplierHasOrder(id, t)) throw new ConflictError('Supplier ini sudah punya Purchase Order. Nonaktifkan saja supaya tidak bisa dipesan lagi');
  if (await supplierHasAgreement(id, t)) throw new ConflictError('Supplier ini sudah punya kesepakatan. Nonaktifkan saja supaya tidak bisa dipakai lagi');
  if (await supplierHasPromo(id, t)) throw new ConflictError('Supplier ini sudah punya promo. Nonaktifkan saja supaya tidak bisa dipakai lagi');
  await deleteSupplier(id, requester.email, t);
};
