import { randomBytes } from 'node:crypto';
import { Transaction } from 'sequelize';
import { hashPassword, comparePassword } from '../../utils/bcrypt';
import { generateTokenPair, refreshAccessToken, verifyRefreshToken } from '../../utils/jwt';
import { findUserByEmail, findUserByUsername, findUserByPhone, findUserById, createUser, updateUser, deleteUser } from './repository';
import { BUYER_ROLE, OWNER_ROLE, type TypeUser } from './model';
import { ConflictError, UnauthorizedError, BadRequestError, ForbiddenError, NotFoundError } from '../../utils/app-error';
import { RegisterInput, LoginInput, CreateEmployeeInput, UpdateProfileInput } from './types';
import { assertNotOwnerRole, findOwnerId } from '../access/service';
import { createCompanyService } from '../company/service';
import { findCompanyById } from '../company/repository';
import { saveAttachment } from '../documents/service';
import { findKaryawanByUserId, touchKaryawanLastLogin, updateKaryawanByUserId } from '../karyawan/repository';

const REGISTERED_TYPES: Record<string, TypeUser> = { [OWNER_ROLE]: 'owner', [BUYER_ROLE]: 'pembeli' };

// form pembeli tidak meminta username, karena masuknya memakai email
const createBuyerUsername = (email: string): string =>
  `${email.split('@')[0]!.slice(0, 30)}-${randomBytes(4).toString('hex')}`;

export const registerService = async (input: RegisterInput, t: Transaction) => {
  const existingEmail = await findUserByEmail(input.email, t);
  if (existingEmail) {
    throw new ConflictError('Email sudah terdaftar', [
      { field: 'email', message: 'Email sudah terdaftar' },
    ]);
  }

  const existingPhone = await findUserByPhone(input.phone, t);
  if (existingPhone) {
    throw new ConflictError('Nomor telepon sudah terdaftar', [
      { field: 'phone', message: 'Nomor telepon sudah terdaftar' },
    ]);
  }

  if (input.role === OWNER_ROLE && !input.company_name) {
    throw new BadRequestError('Validasi gagal', [
      { field: 'company_name', message: 'Nama perusahaan wajib diisi untuk role owner' },
    ]);
  }

  if (input.agree !== true) {
    throw new BadRequestError('Validasi gagal', [
      { field: 'agree', message: 'Anda harus menyetujui syarat dan ketentuan' },
    ]);
  }

  const username = input.role === BUYER_ROLE ? createBuyerUsername(input.email) : input.username;
  const existingUsername = await findUserByUsername(username, t);
  if (existingUsername) {
    throw new ConflictError('Username sudah digunakan', [
      { field: 'username', message: 'Username sudah digunakan' },
    ]);
  }

  const hashedPassword = await hashPassword(input.password);

  const user = await createUser({
    full_name: input.full_name,
    email: input.email,
    phone: input.phone,
    password: hashedPassword,
    role: input.role,
    // selain Owner dan Pembeli dianggap karyawan
    type_user: REGISTERED_TYPES[input.role] ?? 'karyawan',
    username,
    photo_id: null,
    photo_url: null,
    agree: input.agree,
  }, t);

  // owner otomatis dapat company utama saat register.
  // company_cabang = false karena ini PUSAT, bukan cabang —
  // cabang dibuat belakangan lewat /api/cabangs dengan header_id menunjuk ke sini
  if (input.role === OWNER_ROLE) {
    await createCompanyService({
      company_name: input.company_name!,
      company_cabang: false,
      address: input.address?.trim() || null,
      user_id: user.id,
      created_by: user.email,
      updated_by: user.email,
    }, { user_id: user.id, role: user.role }, t);
  }

  return {
    ...generateTokenPair({ user_id: user.id, email: user.email, role: user.role, username: user.username }),
    user: {
      id: user.id,
      username: user.username,
      email: user.email,
      full_name: user.full_name,
      role: user.role,
      type_user: user.type_user,
    },
  };
};

export const createEmployeeService = async (
  input: CreateEmployeeInput,
  requester: { user_id: string; role: string },
  t: Transaction
) => {
  if (requester.role !== OWNER_ROLE) {
    throw new ForbiddenError('Hanya owner yang dapat membuat user karyawan');
  }

  assertNotOwnerRole(input.role, 'role');

  const company = await findCompanyById(input.company_id, t);
  if (!company) throw new NotFoundError('Company tidak ditemukan');

  if (company.user_id !== requester.user_id) {
    throw new ForbiddenError('Company tersebut bukan milik Anda');
  }

  const existingEmail = await findUserByEmail(input.email, t);
  if (existingEmail) {
    throw new ConflictError('Email sudah terdaftar', [
      { field: 'email', message: 'Email sudah terdaftar' },
    ]);
  }

  const existingPhone = await findUserByPhone(input.phone, t);
  if (existingPhone) {
    throw new ConflictError('Nomor telepon sudah terdaftar', [
      { field: 'phone', message: 'Nomor telepon sudah terdaftar' },
    ]);
  }

  const existingUsername = await findUserByUsername(input.username, t);
  if (existingUsername) {
    throw new ConflictError('Username sudah digunakan', [
      { field: 'username', message: 'Username sudah digunakan' },
    ]);
  }

  const hashedPassword = await hashPassword(input.password);

  const user = await createUser({
    full_name: input.full_name,
    email: input.email,
    phone: input.phone,
    password: hashedPassword,
    role: input.role,
    // dibuat owner dari menu karyawan
    type_user: 'karyawan',
    username: input.username,
    photo_id: null,
    photo_url: null,
    agree: true,
    company_id: input.company_id,
    // selalu owner yang membuatnya, header_id dari client diabaikan
    header_id: requester.user_id,
  }, t);

  return {
    id: user.id,
    username: user.username,
    email: user.email,
    phone: user.phone,
    full_name: user.full_name,
    role: user.role,
    company_id: user.company_id,
    header_id: user.header_id,
  };
};

export const updateProfileService = async (
  userId: string,
  input: UpdateProfileInput,
  t: Transaction,
  file?: Express.Multer.File
) => {
  const user = await findUserById(userId, t);
  if (!user) throw new NotFoundError('User tidak ditemukan');

  if (input.phone && input.phone !== user.phone) {
    const existingPhone = await findUserByPhone(input.phone, t);
    if (existingPhone) {
      throw new ConflictError('Nomor telepon sudah terdaftar', [
        { field: 'phone', message: 'Nomor telepon sudah terdaftar' },
      ]);
    }
  }

  const photo = await saveAttachment(
    file,
    { id: user.photo_id, url: user.photo_url },
    { ref_id: user.id, ref_type: 'FILE_USER', user_id: user.id, email: user.email },
    t
  );

  // field diambil eksplisit supaya role, company_id, dan header_id tidak bisa diubah lewat profil sendiri
  await updateUser(userId, {
    ...(input.full_name !== undefined && { full_name: input.full_name }),
    ...(input.phone !== undefined && { phone: input.phone }),
    photo_id: photo.id,
    photo_url: photo.url,
  }, t);

  // nama dan nomor HP karyawan juga tersimpan di menu Karyawan; keduanya harus tetap sama
  if (input.full_name !== undefined || input.phone !== undefined) {
    await updateKaryawanByUserId(userId, {
      ...(input.full_name !== undefined && { name: input.full_name }),
      ...(input.phone !== undefined && { phone: input.phone }),
      updated_by: user.email,
    }, t);
  }

  return findUserById(userId, t);
};

export const getEmployeeByIdService = async (
  id: string,
  requester: { user_id: string; role: string },
  t: Transaction
) => {
  const employee = await findUserById(id, t);
  if (!employee) throw new NotFoundError('User tidak ditemukan');

  const requesterOwnerId = await findOwnerId(requester, t);
  const employeeOwnerId = await findOwnerId({ user_id: employee.id, role: employee.role }, t);

  if (!requesterOwnerId || requesterOwnerId !== employeeOwnerId) {
    throw new ForbiddenError('User tersebut bukan karyawan di grup usaha yang sama dengan Anda');
  }

  return employee;
};

export const deleteEmployeeService = async (
  id: string,
  requester: { user_id: string; role: string },
  t: Transaction
) => {
  if (requester.role !== OWNER_ROLE) {
    throw new ForbiddenError('Hanya owner yang dapat menghapus user karyawan');
  }

  const employee = await findUserById(id, t);
  if (!employee) throw new NotFoundError('User tidak ditemukan');

  const requesterOwnerId = await findOwnerId(requester, t);
  const employeeOwnerId = await findOwnerId({ user_id: employee.id, role: employee.role }, t);

  if (!requesterOwnerId || requesterOwnerId !== employeeOwnerId) {
    throw new ForbiddenError('User tersebut bukan karyawan di grup usaha yang sama dengan Anda');
  }

  await deleteUser(id, t);
};

export const loginService = async (input: LoginInput, t: Transaction) => {
  const user = await findUserByEmail(input.email, t);
  if (!user) {
    throw new UnauthorizedError('Email tidak terdaftar', [
      { field: 'email', message: 'Email tidak terdaftar' },
    ]);
  }

  const isMatch = await comparePassword(input.password, user.password);
  if (!isMatch) {
    throw new UnauthorizedError('Password salah', [
      { field: 'password', message: 'Password salah' },
    ]);
  }

  // Owner dan akun lama yang belum mempunyai profil karyawan tetap dapat login.
  // Tetapi akun yang terhubung ke karyawan mengikuti status akses pada modul Karyawan.
  const karyawan = await findKaryawanByUserId(user.id, t);
  if (karyawan && !karyawan.active) {
    throw new UnauthorizedError('Akses login karyawan sedang dinonaktifkan');
  }

  if (karyawan) await touchKaryawanLastLogin(user.id, t);

  return {
    ...generateTokenPair({ user_id: user.id, email: user.email, role: user.role, username: user.username }),
    user: {
      id: user.id,
      username: user.username,
      email: user.email,
      full_name: user.full_name,
      role: user.role,
      type_user: user.type_user,
    },
  };
};

/** Refresh token yang terbit sebelum password diganti ditolak, supaya perangkat lain ikut keluar */
export const refreshTokenService = async (refreshToken: string) => {
  const { user_id, iat } = verifyRefreshToken(refreshToken);
  const user = await findUserById(user_id);
  const changedAt = user?.password_changed_at ? Math.floor(user.password_changed_at.getTime() / 1000) : 0;
  if (!user || (iat ?? 0) < changedAt) throw new UnauthorizedError('Sesi sudah berakhir. Silakan login kembali');

  return refreshAccessToken(refreshToken);
};
