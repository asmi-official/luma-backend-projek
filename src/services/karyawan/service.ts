import { Op, OrderItem, Transaction, WhereOptions } from 'sequelize';
import { BadRequestError, ConflictError, NotFoundError } from '../../utils/app-error';
import { hashPassword } from '../../utils/bcrypt';
import { assertCanGrant, assertNotOwnerRole, getAllowedBranchIds, resolveCompanyCode, resolveOwnerId } from '../access/service';
import { karyawanIdsInBranches, syncKaryawanBranches } from '../karyawan-branches/repository';
import { generateSerialNumber } from '../naming-series/service';
import { countOwnedCompanies } from '../company/repository';
import { findDuplicateFlexParam, findFlexParamById } from '../flex-params/repository';
import {
  createUser,
  deleteUser,
  findUserByEmail,
  findUserByUsername,
  findUserByPhone,
  updateUser,
} from '../users/repository';
import type { UserCreationAttributes } from '../users/model';
import Karyawan, { KaryawanAttributes } from './model';
import {
  countKaryawansByActive,
  createKaryawan,
  deleteKaryawan,
  findAllKaryawans,
  findKaryawanByEmail,
  findKaryawanByEmployeeId,
  findKaryawanById,
  updateKaryawan,
} from './repository';
import type {
  CreateKaryawanInput,
  KaryawanListQuery,
  ResetKaryawanPasswordInput,
  UpdateKaryawanInput,
} from './types';

type Requester = { user_id: string; role: string; email: string };
type KaryawanWithBranch = KaryawanAttributes & {
  // cabang di-include dari tabel companies
  branch?: { id: string; company_name: string; company_code?: string } | null;
  access_branches?: { company_id: string; company: { company_name: string } }[];
};

const emailPattern = /^\S+@\S+\.\S+$/;
const phonePattern = /^\d{10,15}$/;

const asText = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
const asOptionalText = (value: unknown): string | undefined => value === undefined ? undefined : asText(value);
const asBoolean = (value: unknown): boolean => {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') return !['false', '0', ''].includes(value.toLowerCase().trim());
  return Boolean(value);
};

const throwValidation = (field: string, message: string): never => {
  throw new BadRequestError('Validasi gagal', [{ field, message }]);
};

const assertEmail = (email: string): void => {
  if (!emailPattern.test(email)) throwValidation('email', 'Format email tidak valid');
};

const assertPhone = (phone: string): void => {
  if (!phonePattern.test(phone)) throwValidation('nomorHp', 'Nomor HP harus 10-15 digit angka');
};

const assertPassword = (password: string): void => {
  if (password.length < 8) throwValidation('password', 'Password minimal 8 karakter');
};

const toEmployeeResponse = (source: Karyawan): Record<string, unknown> => {
  const item = source.toJSON() as KaryawanWithBranch;
  return {
    id: item.id,
    userId: item.user_id,
    namaLengkap: item.name,
    name: item.name,
    email: item.email,
    nomorHp: item.phone,
    phone: item.phone,
    idKaryawan: item.employee_id,
    employeeId: item.employee_id,
    role: item.role,
    flexParamsRoleId: item.flex_params_role_id,
    cabangId: item.branch_id,
    branchId: item.branch_id,
    // cabang kini baris companies, namanya di kolom company_name
    cabang: item.branch?.company_name ?? null,
    branch: item.branch?.company_name ?? null,
    // cabang yang boleh dikelola
    aksesCabang: (item.access_branches ?? []).map((row) => ({ id: row.company_id, name: row.company.company_name })),
    loginAccess: item.active,
    active: item.active,
    lastLogin: item.last_login,
    createdAt: item.created_at,
    updatedAt: item.updated_at,
  };
};

// role karyawan boleh merujuk ke flex_params (type_param = ROLE_OWNER) milik owner yang sama.
// dikembalikan agar nama role di kolom `role` ikut tersinkron dengan value_param-nya
const ensureOwnedRole = async (
  flexParamsRoleId: string,
  ownerId: string,
  t: Transaction,
) => {
  const roleParam = await findFlexParamById(flexParamsRoleId, t);

  if (!roleParam || roleParam.type_param !== 'ROLE_OWNER' || roleParam.owner_id !== ownerId) {
    throw new NotFoundError('Role tidak ditemukan');
  }

  return roleParam;
};

// tempat kerja karyawan = baris companies milik owner.
// pusat (company_cabang = false) ikut valid, karena karyawan bisa ditempatkan di pusat
const ensureOwnedBranches = async (branchIds: string[], ownerId: string, t: Transaction) => {
  if ((await countOwnedCompanies(branchIds, ownerId, t)) !== branchIds.length) {
    throw new NotFoundError('Cabang tidak ditemukan');
  }
};

// cabang yang boleh dikelola, tempat kerjanya selalu ikut
const parseBranchIds = async (
  value: unknown,
  branchId: string,
  ownerId: string,
  t: Transaction,
): Promise<string[]> => {
  if (value !== undefined && (!Array.isArray(value) || value.some((id) => typeof id !== 'string'))) {
    throwValidation('cabangIds', 'Cabang yang boleh dikelola tidak valid');
  }

  const ids = Array.from(new Set([branchId, ...((value as string[] | undefined) ?? [])]));
  await ensureOwnedBranches(ids, ownerId, t);
  return ids;
};

// cabang yang ikut dimuat findKaryawanById
const accessBranchIds = (karyawan: Karyawan): string[] =>
  ((karyawan.toJSON() as KaryawanWithBranch).access_branches ?? []).map((row) => row.company_id);

// karyawan milik usaha peminta, dan aksesnya tidak melebihi akses peminta
const getManageableKaryawan = async (id: string, requester: Requester, t: Transaction): Promise<Karyawan> => {
  const owner_id = await resolveOwnerId(requester, t);
  const karyawan = await findKaryawanById(id, t);
  if (!karyawan || karyawan.owner_id !== owner_id) throw new NotFoundError('Karyawan tidak ditemukan');

  await assertCanGrant(
    requester,
    { owner_id, role_id: await findRoleId(karyawan, t), branch_ids: accessBranchIds(karyawan) },
    t,
  );
  return karyawan;
};

// data lama hanya menyimpan nama role
const findRoleId = async (
  karyawan: { flex_params_role_id?: string | null; role: string; owner_id: string },
  t: Transaction,
): Promise<string | undefined> =>
  karyawan.flex_params_role_id ??
  (await findDuplicateFlexParam('ROLE_OWNER', karyawan.role, karyawan.owner_id, t))?.id;

const ensureUniqueKaryawan = async (
  ownerId: string,
  input: { employeeId?: string; email?: string },
  t: Transaction,
  excludeId?: string,
) => {
  if (input.employeeId) {
    const duplicate = await findKaryawanByEmployeeId(ownerId, input.employeeId, t, excludeId);
    if (duplicate) {
      throw new ConflictError('ID karyawan sudah digunakan', [
        { field: 'idKaryawan', message: 'ID karyawan sudah digunakan' },
      ]);
    }
  }

  if (input.email) {
    const duplicate = await findKaryawanByEmail(ownerId, input.email, t, excludeId);
    if (duplicate) {
      throw new ConflictError('Email karyawan sudah digunakan', [
        { field: 'email', message: 'Email karyawan sudah digunakan' },
      ]);
    }
  }
};

// ID karyawan memakai naming-series seperti SKU produk, bukan angka acak.
// counter-nya per owner + tahun + company_code, jadi nomornya urut dan tidak tabrakan.
// format: EMP/2026/HNUQ/0000001
const createEmployeeId = async (
  ownerId: string,
  companyCode: string,
  t: Transaction,
): Promise<string> => {
  const currentYear = new Date().getFullYear();

  return generateSerialNumber('KARYAWAN', ownerId, 'EMP', currentYear, companyCode, t);
};

const assertAccountIdentifiersAvailable = async (
  email: string,
  username: string | undefined,
  t: Transaction,
  currentUserId?: string | null,
  phone?: string,
) => {
  const existingEmail = await findUserByEmail(email, t);
  if (existingEmail && existingEmail.id !== currentUserId) {
    throw new ConflictError('Email sudah terdaftar', [
      { field: 'email', message: 'Email sudah terdaftar' },
    ]);
  }

  if (username) {
    const existingUsername = await findUserByUsername(username, t);
    if (existingUsername && existingUsername.id !== currentUserId) {
      throw new ConflictError('Username sudah digunakan', [
        { field: 'username', message: 'Username sudah digunakan' },
      ]);
    }
  }

  // users.phone unik — dicek di sini supaya pesannya jelas,
  // bukan bocoran mentah 'phone must be unique' dari sequelize
  if (phone) {
    const existingPhone = await findUserByPhone(phone, t);
    if (existingPhone && existingPhone.id !== currentUserId) {
      throw new ConflictError('Nomor HP sudah terdaftar', [
        { field: 'nomorHp', message: 'Nomor HP sudah dipakai akun lain' },
      ]);
    }
  }
};

const createLoginAccount = async (
  input: {
    name: string;
    email: string;
    phone: string;
    role: string;
    username: string;
    password: string;
  },
  ownerId: string,
  t: Transaction,
) => {
  await assertAccountIdentifiersAvailable(input.email, input.username, t, null, input.phone);
  return createUser(
    {
      full_name: input.name,
      email: input.email,
      phone: input.phone,
      role: input.role,
      // dibuat dari menu Karyawan
      type_user: 'karyawan',
      username: input.username,
      password: await hashPassword(input.password),
      agree: true,
      header_id: ownerId,
    } as UserCreationAttributes,
    t,
  );
};

export const createKaryawanService = async (
  rawInput: CreateKaryawanInput,
  requester: Requester,
  t: Transaction,
) => {
  const name = asText(rawInput.namaLengkap);
  const email = asText(rawInput.email).toLowerCase();
  const phone = asText(rawInput.nomorHp);
  const branchId = asText(rawInput.cabangId);
  const role = asText(rawInput.role);
  const flexParamsRoleId = asOptionalText(rawInput.flexParamsRoleId);
  const loginAccess = asBoolean(rawInput.loginAccess);
  const username = asOptionalText(rawInput.username);
  const password = asOptionalText(rawInput.password);

  if (!name) throwValidation('namaLengkap', 'Nama lengkap wajib diisi');
  if (!email) throwValidation('email', 'Email wajib diisi');
  if (!phone) throwValidation('nomorHp', 'Nomor HP wajib diisi');
  if (!branchId) throwValidation('cabangId', 'Cabang wajib diisi');
  if (!role) throwValidation('role', 'Role wajib diisi');
  assertEmail(email);
  assertPhone(phone);
  if (loginAccess && !username) throwValidation('username', 'Username wajib diisi saat akses login aktif');
  if (loginAccess && !password) throwValidation('password', 'Password wajib diisi saat akses login aktif');
  if (password) assertPassword(password);

  const owner_id = await resolveOwnerId(requester, t);
  const company_code = await resolveCompanyCode(requester, t);
  const branchIds = await parseBranchIds(rawInput.cabangIds, branchId, owner_id, t);

  // kalau flexParamsRoleId dikirim, nama role diambil dari value_param-nya
  // supaya kolom `role` tidak melenceng dari master role
  const roleParam = flexParamsRoleId
    ? await ensureOwnedRole(flexParamsRoleId, owner_id, t)
    : null;
  const effectiveRole = roleParam?.value_param ?? role;
  assertNotOwnerRole(effectiveRole, 'role');
  await assertCanGrant(
    requester,
    {
      owner_id,
      role_id: await findRoleId({ flex_params_role_id: flexParamsRoleId || null, role: effectiveRole, owner_id }, t),
      branch_ids: branchIds,
    },
    t,
  );

  const employeeId = asText(rawInput.idKaryawan) || await createEmployeeId(owner_id, company_code, t);
  await ensureUniqueKaryawan(owner_id, { employeeId, email }, t);

  const user = loginAccess
    ? await createLoginAccount(
        { name, email, phone, role: effectiveRole, username: username!, password: password! },
        owner_id,
        t,
      )
    : null;

  const created = await createKaryawan(
    {
      id: crypto.randomUUID(),
      user_id: user?.id ?? null,
      owner_id,
      branch_id: branchId,
      name,
      email,
      phone,
      employee_id: employeeId,
      role: effectiveRole,
      flex_params_role_id: flexParamsRoleId ?? null,
      active: loginAccess,
      created_by: requester.email,
      updated_by: requester.email,
    },
    t,
  );

  await syncKaryawanBranches(created, branchIds, requester, t);

  return toEmployeeResponse((await findKaryawanById(created.id, t))!);
};

// karyawan terlihat dari semua cabang yang dipegangnya, bukan hanya cabang utamanya. null = tanpa batas
const inBranches = (companyIds: string[] | null): WhereOptions =>
  companyIds ? { id: { [Op.in]: karyawanIdsInBranches(companyIds) } } : {};

export const getAllKaryawansService = async (
  query: KaryawanListQuery,
  requester: Requester,
  page: number,
  limit: number,
  t: Transaction,
) => {
  const owner_id = await resolveOwnerId(requester, t);
  const search = asText(query.search);
  const role = asText(query.role);
  const branchId = asText(query.cabangId ?? query.branchId);
  const status = asText(query.status).toLowerCase();
  const sort = asText(query.sort);
  const sortColumns = new Set(['name', 'employee_id', 'role', 'active', 'last_login', 'created_at']);
  const orderDirection: 'ASC' | 'DESC' = asText(query.order).toUpperCase() === 'ASC' ? 'ASC' : 'DESC';

  const where: WhereOptions = {
    owner_id,
    ...(role && { role }),
    ...(status === 'active' && { active: true }),
    ...(status === 'inactive' && { active: false }),
    [Op.and]: [inBranches(await getAllowedBranchIds(requester, t)), inBranches(branchId ? [branchId] : null)],
    ...(search && {
      [Op.or]: [
        { name: { [Op.iLike]: `%${search}%` } },
        { email: { [Op.iLike]: `%${search}%` } },
        { employee_id: { [Op.iLike]: `%${search}%` } },
      ],
    }),
  };
  const order: OrderItem[] = sortColumns.has(sort)
    ? [[sort, orderDirection], ['id', orderDirection]]
    : [['created_at', 'DESC'], ['id', 'DESC']];

  const { rows, count } = await findAllKaryawans(where, order, page, limit, t);
  const summaryWhere = { ...where } as Record<string, unknown>;
  delete summaryWhere.active;
  const summary = await countKaryawansByActive(summaryWhere as WhereOptions, t);

  return { rows: rows.map(toEmployeeResponse), count, ...summary };
};

export const getKaryawanByIdService = async (
  id: string,
  requester: Requester,
  t: Transaction,
) => {
  const owner_id = await resolveOwnerId(requester, t);
  const karyawan = await findKaryawanById(id, t);
  if (!karyawan || karyawan.owner_id !== owner_id) throw new NotFoundError('Karyawan tidak ditemukan');
  const allowed = await getAllowedBranchIds(requester, t);
  if (allowed && !accessBranchIds(karyawan).some((branchId) => allowed.includes(branchId))) {
    throw new NotFoundError('Karyawan tidak ditemukan');
  }
  return toEmployeeResponse(karyawan);
};

export const updateKaryawanService = async (
  id: string,
  rawInput: UpdateKaryawanInput,
  requester: Requester,
  t: Transaction,
) => {
  const karyawan = await getManageableKaryawan(id, requester, t);
  const { owner_id } = karyawan;

  const name = rawInput.namaLengkap !== undefined ? asText(rawInput.namaLengkap) : karyawan.name;
  const email = rawInput.email !== undefined ? asText(rawInput.email).toLowerCase() : karyawan.email;
  const phone = rawInput.nomorHp !== undefined ? asText(rawInput.nomorHp) : karyawan.phone;
  const branchId = rawInput.cabangId !== undefined ? asText(rawInput.cabangId) : karyawan.branch_id;
  const role = rawInput.role !== undefined ? asText(rawInput.role) : karyawan.role;
  const flexParamsRoleId = rawInput.flexParamsRoleId !== undefined
    ? asOptionalText(rawInput.flexParamsRoleId)
    : karyawan.flex_params_role_id;
  const employeeId = rawInput.idKaryawan !== undefined ? asText(rawInput.idKaryawan) : karyawan.employee_id;
  const loginAccess = rawInput.loginAccess !== undefined ? asBoolean(rawInput.loginAccess) : karyawan.active;
  const username = asOptionalText(rawInput.username);
  const password = asOptionalText(rawInput.password);

  if (!name) throwValidation('namaLengkap', 'Nama lengkap wajib diisi');
  if (!email) throwValidation('email', 'Email wajib diisi');
  if (!phone) throwValidation('nomorHp', 'Nomor HP wajib diisi');
  if (!branchId) throwValidation('cabangId', 'Cabang wajib diisi');
  if (!role) throwValidation('role', 'Role wajib diisi');
  if (!employeeId) throwValidation('idKaryawan', 'ID karyawan wajib diisi');
  assertEmail(email);
  assertPhone(phone);
  if (password) assertPassword(password);
  // cabangIds tidak dikirim: akses lama tetap, hanya tempat kerjanya yang mengikuti
  const branchIds = await parseBranchIds(
    rawInput.cabangIds ?? accessBranchIds(karyawan).filter((company_id) => company_id !== karyawan.branch_id),
    branchId,
    owner_id,
    t,
  );
  await ensureUniqueKaryawan(
    owner_id,
    {
      ...(employeeId !== karyawan.employee_id && { employeeId }),
      ...(email !== karyawan.email && { email }),
    },
    t,
    id,
  );

  // role divalidasi ulang hanya kalau id-nya berubah, nama role ikut disinkronkan
  const roleParam = flexParamsRoleId && flexParamsRoleId !== karyawan.flex_params_role_id
    ? await ensureOwnedRole(flexParamsRoleId, owner_id, t)
    : null;
  const effectiveRole = roleParam?.value_param ?? role;
  assertNotOwnerRole(effectiveRole, 'role');
  await assertCanGrant(
    requester,
    {
      owner_id,
      role_id: await findRoleId({ flex_params_role_id: flexParamsRoleId || null, role: effectiveRole, owner_id }, t),
      branch_ids: branchIds,
    },
    t,
  );

  if (loginAccess && !karyawan.user_id && !username) {
    throwValidation('username', 'Username wajib diisi saat akses login diaktifkan');
  }
  if (loginAccess && !karyawan.user_id && !password) {
    throwValidation('password', 'Password wajib diisi saat akses login diaktifkan');
  }

  let userId = karyawan.user_id;
  if (karyawan.user_id) {
    if (username === '') throwValidation('username', 'Username tidak boleh kosong');
    await assertAccountIdentifiersAvailable(email, username, t, karyawan.user_id, phone);
    await updateUser(
      karyawan.user_id,
      {
        full_name: name,
        email,
        phone,
        role: effectiveRole,
        ...(username && { username }),
        ...(password && { password: await hashPassword(password) }),
      },
      t,
    );
  } else if (loginAccess) {
    const user = await createLoginAccount(
      { name, email, phone, role: effectiveRole, username: username!, password: password! },
      owner_id,
      t,
    );
    userId = user.id;
  }

  await updateKaryawan(
    id,
    {
      user_id: userId,
      branch_id: branchId,
      name,
      email,
      phone,
      employee_id: employeeId,
      role: effectiveRole,
      flex_params_role_id: flexParamsRoleId ?? null,
      active: loginAccess,
      updated_by: requester.email,
    },
    t,
  );
  await syncKaryawanBranches(karyawan, branchIds, requester, t);

  return toEmployeeResponse((await findKaryawanById(id, t))!);
};

export const toggleKaryawanActiveService = async (
  id: string,
  requester: Requester,
  t: Transaction,
) => {
  const karyawan = await getManageableKaryawan(id, requester, t);
  if (!karyawan.user_id && !karyawan.active) {
    throw new BadRequestError('Akun login karyawan belum dibuat');
  }

  await updateKaryawan(id, { active: !karyawan.active, updated_by: requester.email }, t);
  return getKaryawanByIdService(id, requester, t);
};

export const resetKaryawanPasswordService = async (
  id: string,
  input: ResetKaryawanPasswordInput,
  requester: Requester,
  t: Transaction,
) => {
  const karyawan = await getManageableKaryawan(id, requester, t);
  if (!karyawan.user_id) throw new BadRequestError('Karyawan belum memiliki akses login');

  const password = asText(input.password);
  if (!password) throwValidation('password', 'Password wajib diisi');
  assertPassword(password);
  await updateUser(karyawan.user_id, { password: await hashPassword(password) }, t);
};

export const deleteKaryawanService = async (id: string, requester: Requester, t: Transaction) => {
  const karyawan = await getManageableKaryawan(id, requester, t);

  if (karyawan.user_id) await deleteUser(karyawan.user_id, t);
  await syncKaryawanBranches(karyawan, [], requester, t);
  await deleteKaryawan(id, requester.email, t);
};
