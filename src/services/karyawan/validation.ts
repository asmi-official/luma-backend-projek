import { invalid } from '../../utils/app-error';
import type { KaryawanAttributes } from './model';
import type { CreateKaryawanInput, UpdateKaryawanInput } from './types';

export const asText = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
const asOptionalText = (value: unknown): string | undefined => value === undefined ? undefined : asText(value);
const asBoolean = (value: unknown): boolean => {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') return !['false', '0', ''].includes(value.toLowerCase().trim());
  return Boolean(value);
};

export const assertPassword = (password: string): void => {
  if (password.length < 8) throw invalid('password', 'Password minimal 8 karakter');
};

/** Isian form karyawan yang sudah dirapikan. Saat mengubah, isian yang tidak dikirim memakai data yang sekarang. */
export const parseKaryawanInput = (
  input: CreateKaryawanInput | UpdateKaryawanInput,
  current?: KaryawanAttributes,
) => {
  const textOr = (value: unknown, fallback: string | undefined) => value === undefined ? fallback ?? '' : asText(value);
  const fields = {
    name: textOr(input.namaLengkap, current?.name),
    email: textOr(input.email, current?.email).toLowerCase(),
    phone: textOr(input.nomorHp, current?.phone),
    branchId: textOr(input.cabangId, current?.branch_id),
    role: textOr(input.role, current?.role),
    flexParamsRoleId: input.flexParamsRoleId === undefined
      ? current?.flex_params_role_id ?? null
      : asText(input.flexParamsRoleId) || null,
    // kosong saat membuat karyawan berarti nomornya dibuat otomatis
    employeeId: textOr(input.idKaryawan, current?.employee_id),
    loginAccess: input.loginAccess === undefined ? current?.active ?? false : asBoolean(input.loginAccess),
    username: asOptionalText(input.username),
    password: asOptionalText(input.password),
  };

  if (!fields.name) throw invalid('namaLengkap', 'Nama lengkap wajib diisi');
  if (!fields.email) throw invalid('email', 'Email wajib diisi');
  if (!fields.phone) throw invalid('nomorHp', 'Nomor HP wajib diisi');
  if (!fields.branchId) throw invalid('cabangId', 'Cabang wajib diisi');
  if (!fields.role) throw invalid('role', 'Role wajib diisi');
  if (current && !fields.employeeId) throw invalid('idKaryawan', 'ID karyawan wajib diisi');
  if (!/^\S+@\S+\.\S+$/.test(fields.email)) throw invalid('email', 'Format email tidak valid');
  if (!/^\d{10,15}$/.test(fields.phone)) throw invalid('nomorHp', 'Nomor HP harus 10-15 digit angka');
  assertLoginFields(fields, !!current?.user_id);
  return fields;
};

const assertLoginFields = (
  { loginAccess, username, password }: { loginAccess: boolean; username?: string; password?: string },
  hasAccount: boolean,
): void => {
  if (loginAccess && !hasAccount) {
    if (!username) throw invalid('username', 'Username wajib diisi saat akses login aktif');
    if (!password) throw invalid('password', 'Password wajib diisi saat akses login aktif');
  }
  if (hasAccount && username === '') throw invalid('username', 'Username tidak boleh kosong');
  if (password) assertPassword(password);
};
