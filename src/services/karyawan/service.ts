import { Op, OrderItem, Transaction, WhereOptions } from 'sequelize';
import { BadRequestError, ConflictError, invalid, NotFoundError } from '../../utils/app-error';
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
import { asText, assertPassword, parseKaryawanInput } from './validation';

type Requester = { user_id: string; role: string; email: string };
type KaryawanWithBranch = KaryawanAttributes & {
  // cabang di-include dari tabel companies
  branch?: { id: string; company_name: string; company_code?: string } | null;
  access_branches?: { company_id: string; company: { company_name: string } }[];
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
    throw invalid('cabangIds', 'Cabang yang boleh dikelola tidak valid');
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

/**
 * Nama role yang disimpan, setelah dipastikan boleh diberikan peminta.
 * Role dari master diperiksa ulang hanya kalau diganti, dan namanya diambil dari sana.
 */
const resolveGrantedRole = async (
  requester: Requester,
  input: { flexParamsRoleId: string | null; role: string; branchIds: string[]; owner_id: string },
  t: Transaction,
  currentRoleId?: string | null,
): Promise<string> => {
  const { flexParamsRoleId, owner_id, branchIds } = input;
  const role = flexParamsRoleId && flexParamsRoleId !== currentRoleId
    ? (await ensureOwnedRole(flexParamsRoleId, owner_id, t)).value_param
    : input.role;

  assertNotOwnerRole(role, 'role');
  const role_id = await findRoleId({ flex_params_role_id: flexParamsRoleId, role, owner_id }, t);
  await assertCanGrant(requester, { owner_id, role_id, branch_ids: branchIds }, t);
  return role;
};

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

// akun login mengikuti data karyawannya; mengembalikan id akunnya, null kalau belum punya
const saveLoginAccount = async (
  account: ReturnType<typeof parseKaryawanInput>,
  current: { user_id: string | null; owner_id: string },
  t: Transaction,
): Promise<string | null> => {
  const { name, email, phone, role, username, password } = account;

  if (current.user_id) {
    await assertAccountIdentifiersAvailable(email, username, t, current.user_id, phone);
    await updateUser(
      current.user_id,
      {
        full_name: name,
        email,
        phone,
        role,
        ...(username && { username }),
        ...(password && { password: await hashPassword(password) }),
      },
      t,
    );
    return current.user_id;
  }

  if (!account.loginAccess) return null;
  const user = await createLoginAccount(
    { name, email, phone, role, username: username!, password: password! },
    current.owner_id,
    t,
  );
  return user.id;
};

export const createKaryawanService = async (
  rawInput: CreateKaryawanInput,
  requester: Requester,
  t: Transaction,
) => {
  const input = parseKaryawanInput(rawInput);
  const owner_id = await resolveOwnerId(requester, t);
  const branchIds = await parseBranchIds(rawInput.cabangIds, input.branchId, owner_id, t);
  const role = await resolveGrantedRole(requester, { ...input, branchIds, owner_id }, t);

  const employeeId = input.employeeId
    || await createEmployeeId(owner_id, await resolveCompanyCode(requester, t), t);
  await ensureUniqueKaryawan(owner_id, { employeeId, email: input.email }, t);
  const user_id = await saveLoginAccount({ ...input, role }, { user_id: null, owner_id }, t);

  const created = await createKaryawan(
    {
      id: crypto.randomUUID(),
      user_id,
      owner_id,
      branch_id: input.branchId,
      name: input.name,
      email: input.email,
      phone: input.phone,
      employee_id: employeeId,
      role,
      flex_params_role_id: input.flexParamsRoleId,
      active: input.loginAccess,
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
  const input = parseKaryawanInput(rawInput, karyawan);

  // cabangIds tidak dikirim: akses lama tetap, hanya tempat kerjanya yang mengikuti
  const branchIds = await parseBranchIds(
    rawInput.cabangIds ?? accessBranchIds(karyawan).filter((company_id) => company_id !== karyawan.branch_id),
    input.branchId,
    owner_id,
    t,
  );
  await ensureUniqueKaryawan(
    owner_id,
    {
      ...(input.employeeId !== karyawan.employee_id && { employeeId: input.employeeId }),
      ...(input.email !== karyawan.email && { email: input.email }),
    },
    t,
    id,
  );
  const role = await resolveGrantedRole(
    requester, { ...input, branchIds, owner_id }, t, karyawan.flex_params_role_id,
  );
  const user_id = await saveLoginAccount({ ...input, role }, karyawan, t);

  await updateKaryawan(
    id,
    {
      user_id,
      branch_id: input.branchId,
      name: input.name,
      email: input.email,
      phone: input.phone,
      employee_id: input.employeeId,
      role,
      flex_params_role_id: input.flexParamsRoleId,
      active: input.loginAccess,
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
  if (!password) throw invalid('password', 'Password wajib diisi');
  assertPassword(password);
  await updateUser(karyawan.user_id, { password: await hashPassword(password) }, t);
};

export const deleteKaryawanService = async (id: string, requester: Requester, t: Transaction) => {
  const karyawan = await getManageableKaryawan(id, requester, t);

  if (karyawan.user_id) await deleteUser(karyawan.user_id, t);
  await syncKaryawanBranches(karyawan, [], requester, t);
  await deleteKaryawan(id, requester.email, t);
};
