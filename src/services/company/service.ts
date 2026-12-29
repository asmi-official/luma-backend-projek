import { Transaction, WhereOptions, OrderItem, Op } from 'sequelize';
import {
  createCompany,
  findCompanyById,
  findCompanyByCode,
  findPusatByOwner,
  findAllCabangs,
  findAllCompanies,
  updateCompany,
  deleteCompany,
} from './repository';
import {
  findUserByEmail,
  findUserByUsername,
  findUserByPhone,
  findCabangManager,
  createUser,
  updateUser,
} from '../users/repository';
import { OWNER_ROLE } from '../users/model';
import { assertBranchAccess, assertNotOwnerRole, branchCondition, findOwnerId, resolveOwnerId, type Requester } from '../access/service';
import type { UserCreationAttributes } from '../users/model';
import { hashPassword } from '../../utils/bcrypt';
import {
  NotFoundError,
  ForbiddenError,
  ConflictError,
  BadRequestError,
  InternalServerError,
} from '../../utils/app-error';
import { assertUuid } from '../../utils/quantity';
import { normalizeTime } from '../../utils/time';
import { assertTypeChangeable } from './running-supply';
import { resolveBusinessType } from './business-type';
import { parseBankAccount } from './bank-account';
import { parseTaxRate } from './tax';
import { CompanyCreationAttributes } from './model';
import {
  CreateCompanyInput,
  UpdateCompanyInput,
  CreateCabangInput,
  UpdateCabangInput,
  CabangManagerInput,
  UpdateCabangManagerInput,
} from './types';

// huruf kapital + angka, tanpa karakter yang mudah tertukar saat dibaca manusia (I, O, 0, 1)
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 4;
const MAX_CODE_ATTEMPTS = 10;

const randomCode = (): string => {
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i += 1) {
    code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  }
  return code;
};

// company_code digenerate server (bukan input client): acak 4 karakter A-Z/0-9,
// diulang kalau kebetulan sudah dipakai company lain
export const generateCompanyCode = async (t: Transaction): Promise<string> => {
  for (let attempt = 0; attempt < MAX_CODE_ATTEMPTS; attempt += 1) {
    const code = randomCode();
    const existing = await findCompanyByCode(code, t);
    if (!existing) return code;
  }

  throw new InternalServerError('Gagal membuat kode perusahaan, silakan coba lagi');
};

export const createCompanyService = async (
  input: CreateCompanyInput,
  requester: { user_id: string; role: string },
  t: Transaction
) => {
  const owner_id = await findOwnerId(requester, t);
  const company_code = await generateCompanyCode(t);

  const tax_rate = parseTaxRate(input.tax_rate ?? 0);
  const business_type_id = await resolveBusinessType(input.business_type_id, t);
  return createCompany({ ...input, tax_rate, business_type_id, owner_id, company_code, company_type: 'branch' } as CompanyCreationAttributes, t);
};

export const getAllCompaniesService = async (
  where: WhereOptions,
  order: OrderItem[],
  requester: Requester,
  t: Transaction
) => {
  const scope = [{ owner_id: await resolveOwnerId(requester, t) }, await branchCondition(requester, 'id', t)];
  return findAllCompanies({ [Op.and]: [where, ...scope] }, order, t);
};

export const getCompanyByIdService = async (id: string, requester: Requester, t: Transaction) => {
  const owner_id = await resolveOwnerId(requester, t);
  const company = await findCompanyById(assertUuid(id, 'id', 'ID company'), t);
  if (!company || company.owner_id !== owner_id) throw new NotFoundError('Company tidak ditemukan');
  await assertBranchAccess(requester, id, t, 'Company tidak ditemukan');
  return company;
};

export const updateCompanyService = async (
  id: string,
  input: UpdateCompanyInput,
  requester: { user_id: string; role: string },
  t: Transaction
) => {
  const company = await findCompanyById(id, t);
  if (!company) throw new NotFoundError('Company tidak ditemukan');

  if (requester.role !== OWNER_ROLE || company.user_id !== requester.user_id) {
    throw new ForbiddenError('Hanya owner pemilik company yang dapat mengupdate data ini');
  }

  // field diambil eksplisit supaya company_code (digenerate server) dan kolom
  // kepemilikan tidak bisa ikut tertimpa lewat body request
  await updateCompany(
    id,
    {
      ...(input.company_name !== undefined && { company_name: input.company_name }),
      ...(input.company_cabang !== undefined && { company_cabang: input.company_cabang }),
      ...(input.header_id !== undefined && { header_id: input.header_id }),
      updated_by: input.updated_by,
    },
    t
  );

  return findCompanyById(id, t);
};

export const deleteCompanyService = async (
  id: string,
  deleted_by: string,
  requester: { user_id: string; role: string },
  t: Transaction
) => {
  const company = await findCompanyById(id, t);
  if (!company) throw new NotFoundError('Company tidak ditemukan');

  if (requester.role !== OWNER_ROLE || company.user_id !== requester.user_id) {
    throw new ForbiddenError('Hanya owner pemilik company yang dapat menghapus data ini');
  }

  await updateCompany(id, { deleted_by }, t);
  await deleteCompany(id, t);
};

// ============================================================
// CABANG
// cabang = baris `companies` dengan company_cabang = true,
// header_id menunjuk ke company pusat milik owner.
// tidak ada tabel terpisah supaya tidak ada dua sumber kebenaran.
// ============================================================

// hanya Owner yang boleh mengelola cabang
const resolveCabangOwner = (requester: { user_id: string; role: string }): string => {
  if (requester.role !== OWNER_ROLE) {
    throw new ForbiddenError('Hanya Owner yang dapat mengelola cabang');
  }

  return requester.user_id;
};

// buat user pengelola cabang: type_user = 'pengelola_cabang',
// company_id menunjuk ke cabang yang baru dibuat
const createCabangManager = async (
  manager: CabangManagerInput,
  company_id: string,
  owner_id: string,
  t: Transaction
) => {
  const errors: { field: string; message: string }[] = [];
  if (!manager.username?.trim()) errors.push({ field: 'manager.username', message: 'Username wajib diisi' });
  if (!manager.full_name?.trim()) errors.push({ field: 'manager.full_name', message: 'Nama pengguna wajib diisi' });
  if (!manager.email?.trim()) errors.push({ field: 'manager.email', message: 'Email wajib diisi' });
  if (!manager.password?.trim()) errors.push({ field: 'manager.password', message: 'Password wajib diisi' });
  if (!manager.role?.trim()) errors.push({ field: 'manager.role', message: 'Role wajib diisi' });
  if (!manager.phone?.trim()) errors.push({ field: 'manager.phone', message: 'Nomor telepon pengelola wajib diisi' });

  if (errors.length > 0) throw new BadRequestError('Validasi gagal', errors);
  assertNotOwnerRole(manager.role, 'manager.role');

  const existingEmail = await findUserByEmail(manager.email, t);
  if (existingEmail) {
    throw new ConflictError('Email sudah terdaftar', [
      { field: 'manager.email', message: 'Email sudah terdaftar' },
    ]);
  }

  const existingUsername = await findUserByUsername(manager.username, t);
  if (existingUsername) {
    throw new ConflictError('Username sudah digunakan', [
      { field: 'manager.username', message: 'Username sudah digunakan' },
    ]);
  }

  // users.phone unik, jadi bentroknya dicek di sini supaya pesannya jelas
  const existingPhone = await findUserByPhone(manager.phone, t);
  if (existingPhone) {
    throw new ConflictError('Nomor telepon sudah terdaftar', [
      { field: 'manager.phone', message: 'Nomor telepon sudah terdaftar' },
    ]);
  }

  const user = await createUser(
    {
      username: manager.username.trim(),
      full_name: manager.full_name.trim(),
      email: manager.email.trim(),
      phone: manager.phone.trim(),
      password: await hashPassword(manager.password),
      role: manager.role.trim(),
      type_user: 'pengelola_cabang',
      agree: true,
      company_id,
      header_id: owner_id,
    } as UserCreationAttributes,
    t
  );

  // password tidak pernah dikembalikan ke client
  const { password: _password, ...safeUser } = user.toJSON() as unknown as Record<string, unknown>;
  return safeUser;
};

export const createCabangService = async (
  input: CreateCabangInput,
  requester: { user_id: string; role: string; email: string },
  t: Transaction
) => {
  const errors: { field: string; message: string }[] = [];
  if (!input.company_name?.trim()) errors.push({ field: 'company_name', message: 'Nama cabang wajib diisi' });
  if (!input.address?.trim()) errors.push({ field: 'address', message: 'Alamat wajib diisi' });
  if (!input.phone?.trim()) errors.push({ field: 'phone', message: 'Nomor telepon wajib diisi' });
  if (!input.open_time?.trim()) errors.push({ field: 'open_time', message: 'Jam buka wajib diisi' });
  if (!input.close_time?.trim()) errors.push({ field: 'close_time', message: 'Jam tutup wajib diisi' });

  if (errors.length > 0) throw new BadRequestError('Validasi gagal', errors);

  const owner_id = resolveCabangOwner(requester);

  // cabang harus menempel ke company pusat milik owner
  const pusat = await findPusatByOwner(owner_id, t);
  if (!pusat) {
    throw new NotFoundError('Company pusat belum ada, buat company terlebih dahulu');
  }

  const company_code = await generateCompanyCode(t);

  const cabang = await createCompany(
    {
      company_name: input.company_name.trim(),
      company_code,
      company_cabang: true,
      address: input.address.trim(),
      phone: input.phone.trim(),
      open_time: normalizeTime(input.open_time, 'open_time'),
      close_time: normalizeTime(input.close_time, 'close_time'),
      tax_rate: parseTaxRate(input.tax_rate ?? 0),
      business_type_id: await resolveBusinessType(input.business_type_id, t),
      ...parseBankAccount(input),
      user_id: requester.user_id,
      owner_id,
      header_id: pusat.id,
      created_by: requester.email,
      updated_by: requester.email,
    } as CompanyCreationAttributes,
    t
  );

  // akun pengelola opsional, mengikuti toggle "Aktifkan akun pengelola" di form
  const manager = input.manager
    ? await createCabangManager(input.manager, cabang.id, owner_id, t)
    : null;

  return { ...cabang.toJSON(), manager };
};

export const getAllCabangsService = async (
  requester: Requester,
  where: WhereOptions,
  order: OrderItem[],
  page: number,
  limit: number,
  t: Transaction,
  search?: string
) => {
  // karyawan hanya melihat cabang yang diizinkan owner untuknya
  const owner_id = await findOwnerId(requester, t);
  const branches = await branchCondition(requester, 'id', t);

  // semua company milik owner ikut (pusat + cabang).
  // kalau frontend hanya mau cabang, kirim filter company_cabang = true
  const keyword = search?.trim();
  const effectiveWhere = {
    ...where,
    owner_id,
    [Op.and]: [
      branches,
      ...(keyword ? [
        {
          [Op.or]: [
            { company_name: { [Op.iLike]: '%' + keyword + '%' } },
            { company_code: { [Op.iLike]: '%' + keyword + '%' } },
          ],
        },
      ] : []),
    ],
  };

  return findAllCabangs(effectiveWhere, order, page, limit, t);
};

export const getCabangByIdService = async (
  id: string,
  requester: Requester,
  t: Transaction
) => {
  const owner_id = await findOwnerId(requester, t);
  const cabang = await findCompanyById(id, t);

  // pusat maupun cabang sama-sama bisa dibuka, asal milik owner yang sama
  if (!cabang || cabang.owner_id !== owner_id) {
    throw new NotFoundError('Cabang tidak ditemukan');
  }
  await assertBranchAccess(requester, id, t);

  // akun pengelola ikut dikembalikan supaya halaman Ubah Cabang bisa
  // menampilkan username/nama/email yang sedang terpasang.
  // pusat selalu null: pengelolanya owner itu sendiri, tidak ada akun terpisah.
  // findCabangManager sudah mengecualikan kolom password
  const manager = cabang.company_cabang ? await findCabangManager(id, t) : null;

  return {
    ...cabang.toJSON(),
    manager: manager ? manager.toJSON() : null,
  };
};


// ubah akun pengelola cabang. dipakai saat update:
// - cabang sudah punya pengelola  -> field yang dikirim saja yang diubah
// - cabang belum punya pengelola  -> akun baru dibuat, semua field wajib
const upsertCabangManager = async (
  input: UpdateCabangManagerInput,
  company_id: string,
  owner_id: string,
  t: Transaction
) => {
  const existing = await findCabangManager(company_id, t);

  // belum ada akun -> perlakukan sebagai pembuatan baru
  if (!existing) {
    return createCabangManager(input as CabangManagerInput, company_id, owner_id, t);
  }

  assertNotOwnerRole(input.role, 'manager.role');

  // email/username/phone unik, jadi bentrok dicek dulu supaya pesannya jelas
  const email = input.email?.trim();
  if (email && email !== existing.email) {
    const duplicate = await findUserByEmail(email, t);
    if (duplicate && duplicate.id !== existing.id) {
      throw new ConflictError('Email sudah terdaftar', [
        { field: 'manager.email', message: 'Email sudah terdaftar' },
      ]);
    }
  }

  const username = input.username?.trim();
  if (username && username !== existing.username) {
    const duplicate = await findUserByUsername(username, t);
    if (duplicate && duplicate.id !== existing.id) {
      throw new ConflictError('Username sudah digunakan', [
        { field: 'manager.username', message: 'Username sudah digunakan' },
      ]);
    }
  }

  const phone = input.phone?.trim();
  if (phone && phone !== existing.phone) {
    const duplicate = await findUserByPhone(phone, t);
    if (duplicate && duplicate.id !== existing.id) {
      throw new ConflictError('Nomor telepon sudah terdaftar', [
        { field: 'manager.phone', message: 'Nomor telepon sudah terdaftar' },
      ]);
    }
  }

  // field diambil eksplisit supaya type_user/company_id/header_id
  // tidak bisa ikut tertimpa lewat body request
  await updateUser(
    existing.id,
    {
      ...(username && { username }),
      ...(input.full_name?.trim() && { full_name: input.full_name.trim() }),
      ...(email && { email }),
      ...(phone && { phone }),
      ...(input.role?.trim() && { role: input.role.trim() }),
      // password hanya diubah kalau memang dikirim (fitur reset password)
      ...(input.password?.trim() && { password: await hashPassword(input.password) }),
    },
    t
  );

  const updated = await findCabangManager(company_id, t);
  return updated ? updated.toJSON() : null;
};

export const updateCabangService = async (
  id: string,
  input: UpdateCabangInput,
  requester: { user_id: string; role: string; email: string },
  t: Transaction
) => {
  const owner_id = resolveCabangOwner(requester);
  const target = await getCabangByIdService(id, requester, t);

  // pusat tidak punya akun pengelola — pengelolanya owner itu sendiri
  if (input.manager && !target.company_cabang) {
    throw new BadRequestError('Pusat tidak memiliki akun pengelola cabang', [
      {
        field: 'manager',
        message: 'Akses pengelola hanya tersedia untuk cabang, bukan pusat',
      },
    ]);
  }

  const business_type_id = input.business_type_id === undefined ? target.business_type_id : await resolveBusinessType(input.business_type_id, t);
  await assertTypeChangeable(target, business_type_id, t);

  // field diambil eksplisit supaya company_cabang/header_id/owner_id
  // tidak bisa ikut tertimpa lewat body request
  await updateCompany(
    id,
    {
      ...(input.company_name !== undefined && { company_name: input.company_name.trim() }),
      ...(input.address !== undefined && { address: input.address }),
      ...(input.phone !== undefined && { phone: input.phone }),
      ...(input.open_time !== undefined && { open_time: normalizeTime(input.open_time, 'open_time') }),
      ...(input.close_time !== undefined && { close_time: normalizeTime(input.close_time, 'close_time') }),
      ...(input.tax_rate !== undefined && { tax_rate: parseTaxRate(input.tax_rate) }),
      business_type_id,
      ...parseBankAccount(input),
      updated_by: requester.email,
    },
    t
  );

  // akun pengelola hanya disentuh kalau `manager` memang dikirim
  if (input.manager) {
    await upsertCabangManager(input.manager, id, owner_id, t);
  }

  return getCabangByIdService(id, requester, t);
};

export const deleteCabangService = async (
  id: string,
  requester: { user_id: string; role: string; email: string },
  t: Transaction
) => {
  resolveCabangOwner(requester);
  await getCabangByIdService(id, requester, t);

  await updateCompany(id, { deleted_by: requester.email }, t);
  await deleteCompany(id, t);
};
