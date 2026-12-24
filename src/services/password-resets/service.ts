import crypto from 'crypto';
import sequelize from '../../databases';
import { sendMail } from '../../clients/mail';
import { comparePassword, hashPassword } from '../../utils/bcrypt';
import { BadRequestError, invalid, TooManyRequestsError } from '../../utils/app-error';
import { findKaryawanByUserId } from '../karyawan/repository';
import { asText, assertPassword } from '../karyawan/validation';
import type User from '../users/model';
import { findUserByEmail, lockUser, updateUser } from '../users/repository';
import { resetCodeEmail } from './email';
import { claimAttempt, createCode, deleteCode, deleteCodesBefore, deleteUserCodes, findLatestCode, findRecentCodes, releaseAttempt } from './repository';
import type { CheckCodeInput, RequestCodeInput, ResetPasswordInput } from './types';

const CODE_MINUTES = 10;
const RESEND_SECONDS = 60;
const DAY_MS = 24 * 60 * 60 * 1000;
// 10 kode x 5 tebakan sehari: peluang menebak 6 angka tetap di bawah 0,01%
const MAX_CODES_PER_DAY = 10;
const MAX_ATTEMPTS = 5;

const WRONG_CODE = 'Kode salah atau sudah tidak berlaku';

const findResettableUser = async (email: unknown): Promise<User> => {
  const address = asText(email);
  if (!address) throw invalid('email', 'Email wajib diisi');
  const user = await findUserByEmail(address);
  if (!user) throw invalid('email', 'Email tidak terdaftar');

  const karyawan = await findKaryawanByUserId(user.id);
  if (karyawan && !karyawan.active) throw invalid('email', 'Akses login karyawan sedang dinonaktifkan');
  return user;
};

/** Baris user dikunci, supaya permintaan yang datang bersamaan tidak melewati jeda dan batas harian */
const issueCode = (user_id: string, code_hash: string) =>
  sequelize.transaction(async (t) => {
    await lockUser(user_id, t);
    const now = Date.now();
    const dayAgo = new Date(now - DAY_MS);
    const recent = await findRecentCodes(user_id, dayAgo, t);

    const wait = recent[0] ? Math.ceil((recent[0].created_at.getTime() + RESEND_SECONDS * 1000 - now) / 1000) : 0;
    if (wait > 0) throw new TooManyRequestsError(`Tunggu ${wait} detik sebelum meminta kode lagi`, wait);
    if (recent.length >= MAX_CODES_PER_DAY) {
      const retryAfter = Math.ceil((recent[recent.length - 1]!.created_at.getTime() + DAY_MS - now) / 1000);
      throw new TooManyRequestsError('Sudah terlalu banyak meminta kode hari ini. Coba lagi besok', retryAfter);
    }

    await deleteCodesBefore(user_id, dayAgo, t);
    return createCode({ user_id, code_hash, expires_at: new Date(now + CODE_MINUTES * 60 * 1000) }, t);
  });

export const requestCodeService = async (input: RequestCodeInput | undefined) => {
  const user = await findResettableUser(input?.email);
  const code = String(crypto.randomInt(1_000_000)).padStart(6, '0');
  const reset = await issueCode(user.id, await hashPassword(code));

  try {
    await sendMail({ to: user.email, ...resetCodeEmail({ name: user.full_name, code, minutes: CODE_MINUTES }) });
  } catch (err) {
    // kodenya tidak pernah sampai, jadi pengguna boleh langsung mencoba lagi
    await deleteCode(reset.id);
    throw err;
  }
  return { resend_after: RESEND_SECONDS, expires_in: CODE_MINUTES * 60 };
};

const checkCode = async (input: CheckCodeInput | undefined): Promise<User> => {
  const code = asText(input?.code);
  if (!code) throw invalid('code', 'Kode wajib diisi');

  const user = await findResettableUser(input?.email);
  const reset = await findLatestCode(user.id);
  if (!reset || reset.expires_at.getTime() < Date.now()) throw invalid('code', WRONG_CODE);
  if (!(await claimAttempt(reset.id, MAX_ATTEMPTS))) throw invalid('code', 'Terlalu banyak kode yang salah. Minta kode baru');
  if (!(await comparePassword(code, reset.code_hash))) throw invalid('code', WRONG_CODE);

  await releaseAttempt(reset.id);
  return user;
};

export const verifyCodeService = async (input: CheckCodeInput | undefined): Promise<void> => {
  await checkCode(input);
};

export const resetPasswordService = async (input: ResetPasswordInput | undefined): Promise<void> => {
  // spasi di awal atau akhir adalah bagian dari password
  const password = typeof input?.password === 'string' ? input.password : '';
  if (!password) throw invalid('password', 'Password wajib diisi');
  assertPassword(password);

  const user = await checkCode(input);
  const hashed = await hashPassword(password);
  await sequelize.transaction(async (t) => {
    if (!(await deleteUserCodes(user.id, t))) throw new BadRequestError('Kode sudah dipakai');
    await updateUser(user.id, { password: hashed }, t);
  });
};
