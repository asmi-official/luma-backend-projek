import { Op, type Transaction, type WhereOptions } from 'sequelize';
import { assertBranchAccess, branchCondition, resolveBranch, resolveOwnerId, type Requester } from '../access/service';
import { parseBankAccount } from '../company/bank-account';
import type Company from '../company/model';
import { generateCompanyCode } from '../company/service';
import { parsePhone } from '../transactions/validation';
import { invalid, NotFoundError } from '../../utils/app-error';
import { assertUuid } from '../../utils/quantity';
import { createSupplier, deleteSupplier, findSupplierById, findSupplierByName, findSuppliers, updateSupplier } from './repository';
import type { SupplierInput } from './types';

type Actor = Requester & { email: string };

const NOT_FOUND = 'Supplier tidak ditemukan';
const MAX_NAME = 150;
const MAX_ADDRESS = 500;

/** Kolom companies yang khusus cabang (kode, pajak, jam buka) tidak ikut dikirim */
const toSupplier = (row: Company) => ({
  id: row.id,
  name: row.company_name,
  phone: row.phone,
  address: row.address,
  bank_name: row.bank_name,
  bank_account_no: row.bank_account_no,
  bank_account_name: row.bank_account_name,
  company_id: row.header_id,
  created_at: row.created_at,
  updated_at: row.updated_at,
});

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

const parseName = (value: unknown): string => {
  const name = text(value);
  if (!name) throw invalid('name', 'Nama supplier wajib diisi');
  if (name.length > MAX_NAME) throw invalid('name', `Nama supplier maksimal ${MAX_NAME} karakter`);
  return name;
};

const parseAddress = (value: unknown): string | null => {
  const address = text(value);
  if (address.length > MAX_ADDRESS) throw invalid('address', `Alamat maksimal ${MAX_ADDRESS} karakter`);
  return address || null;
};

/** Hanya isian yang dikirim, supaya yang lain tidak ikut terhapus */
const parseContact = (input: SupplierInput) => ({
  ...(input.phone !== undefined && { phone: text(input.phone) ? parsePhone(input.phone, 'phone', 'Nomor WhatsApp') : null }),
  ...(input.address !== undefined && { address: parseAddress(input.address) }),
  ...parseBankAccount(input),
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
  const name = parseName(input.name);
  const contact = parseContact(input);
  const owner_id = await resolveOwnerId(requester, t);
  const branch = await resolveBranch(requester, owner_id, input.company_id as string | undefined, t);
  await assertNameFree(branch.id, name, t);

  const supplier = await createSupplier(
    {
      company_name: name,
      company_code: await generateCompanyCode(t),
      ...contact,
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

type SupplierQuery = { company_id?: string; search?: string; page: number; limit: number };

export const getSuppliersService = async ({ company_id, search, page, limit }: SupplierQuery, requester: Requester, t: Transaction) => {
  const conditions: WhereOptions[] = [{ owner_id: await resolveOwnerId(requester, t) }, await branchCondition(requester, 'header_id', t)];
  if (company_id) conditions.push({ header_id: assertUuid(company_id, 'company_id', 'Cabang') });

  const keyword = search?.trim();
  if (keyword) {
    const like = { [Op.iLike]: `%${keyword}%` };
    conditions.push({ [Op.or]: [{ company_name: like }, { phone: like }, { address: like }] });
  }

  const { rows, count } = await findSuppliers({ [Op.and]: conditions }, page, limit, t);
  return { rows: rows.map(toSupplier), count };
};

export const getSupplierByIdService = async (id: string, requester: Requester, t: Transaction) =>
  toSupplier(await findOwnSupplier(id, requester, t));

export const updateSupplierService = async (id: string, input: SupplierInput, requester: Actor, t: Transaction) => {
  const supplier = await findOwnSupplier(id, requester, t);
  const name = input.name === undefined ? supplier.company_name : parseName(input.name);
  await assertNameFree(supplier.header_id!, name, t, id);

  await updateSupplier(id, { company_name: name, ...parseContact(input), updated_by: requester.email }, t);
  return getSupplierByIdService(id, requester, t);
};

export const deleteSupplierService = async (id: string, requester: Actor, t: Transaction): Promise<void> => {
  await findOwnSupplier(id, requester, t);
  await deleteSupplier(id, requester.email, t);
};
