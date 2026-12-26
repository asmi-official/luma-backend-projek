import { Op, Transaction, WhereOptions } from 'sequelize';
import { OWNER_ROLE } from '../users/model';
import { findUserById } from '../users/repository';
import { findKaryawanByUserId } from '../karyawan/repository';
import { findKaryawanBranchIds } from '../karyawan-branches/repository';
import { findDuplicateFlexParam } from '../flex-params/repository';
import FlexParam from '../flex-params/model';
import Company from '../company/model';
import { findCompanyById, findCompanyByUserId, findPusatByOwner } from '../company/repository';
import { findRoleMenuPermissionsByRoleId } from '../role-menu-permissions/repository';
import { BadRequestError, ForbiddenError, NotFoundError } from '../../utils/app-error';
import type { JwtPayload } from '../../utils/jwt';
import { assertUuid } from '../../utils/quantity';

/** Peminta yang sudah dikenali; kirim req.user! apa adanya supaya izin x-api-key ikut terbawa */
export type Requester = Pick<JwtPayload, 'user_id' | 'role' | 'api_access'>;

const MENU_TYPE_PARAM = 'MENU_APP_LUMA';
const ROLE_TYPE_PARAM = 'ROLE_OWNER';
const DEFAULT_COMPANY_CODE = 'COMP';

// akses peminta dibaca sekali per request: middleware dan service memakai objek req.user yang sama,
// dan request berikutnya membawa objek baru, jadi perubahan akses tetap langsung berlaku
const requestCache = new WeakMap<Requester, Map<string, Promise<unknown>>>();

const oncePerRequest = <T>(requester: Requester, key: string, load: () => Promise<T>): Promise<T> => {
  const cache = requestCache.get(requester) ?? new Map<string, Promise<unknown>>();
  requestCache.set(requester, cache);
  if (!cache.has(key)) cache.set(key, load());
  return cache.get(key) as Promise<T>;
};

/** user_id-nya adalah pemilik usaha: Owner sendiri, atau x-api-key yang dibuatnya */
const isOwnerAccount = ({ role, api_access }: Requester): boolean => role === OWNER_ROLE || !!api_access;

const findRequesterUser = (requester: Requester, t?: Transaction) =>
  oncePerRequest(requester, 'user', () => findUserById(requester.user_id, t));

const findRequesterKaryawan = (requester: Requester, t?: Transaction) =>
  oncePerRequest(requester, 'karyawan', () => findKaryawanByUserId(requester.user_id, t));

/**
 * Pemilik usaha tempat akun ini bekerja; null kalau akun tidak terhubung ke usaha mana pun.
 * Akun lama ada yang header_id-nya kosong, jadi pemiliknya dibaca dari cabang akun itu.
 */
export const findOwnerId = async (account: Requester, t?: Transaction): Promise<string | null> => {
  if (isOwnerAccount(account)) return account.user_id;

  const user = await findRequesterUser(account, t);
  if (user?.header_id) return user.header_id;
  if (!user?.company_id) return null;
  return (await findCompanyById(user.company_id, t))?.owner_id ?? null;
};

/** Pemilik usaha peminta. Selalu dari database, tidak pernah dari kiriman client. */
export const resolveOwnerId = async (requester: Requester, t?: Transaction): Promise<string> => {
  const owner_id = await findOwnerId(requester, t);
  if (!owner_id) throw new ForbiddenError('Akun Anda belum terhubung ke usaha mana pun');
  return owner_id;
};

/** Kode perusahaan peminta, dipakai di nomor dokumen dan ID karyawan. */
export const resolveCompanyCode = async (requester: Requester, t?: Transaction): Promise<string> => {
  if (isOwnerAccount(requester)) {
    return (await findCompanyByUserId(requester.user_id, t))?.company_code ?? DEFAULT_COMPANY_CODE;
  }
  const user = await findRequesterUser(requester, t);
  const company = user?.company_id ? await findCompanyById(user.company_id, t) : null;
  return company?.company_code || DEFAULT_COMPANY_CODE;
};

// nama role Owner membuka semua akses, jadi tidak boleh dipakai karyawan
export const assertNotOwnerRole = (role: string | undefined, field: string): void => {
  if (role?.trim().toLowerCase() === OWNER_ROLE.toLowerCase()) {
    throw new BadRequestError('Validasi gagal', [{ field, message: 'Nama role Owner tidak boleh dipakai' }]);
  }
};

// nama menu yang dibuka sebuah role. menu yang diberikan ikut membuka turunannya:
// memberi "Data Master" berarti Kategori, Metode Pembayaran, dst ikut terbuka
export const getRoleMenus = async (owner_id: string, role_id: string, t?: Transaction): Promise<string[]> => {
  const permissions = await findRoleMenuPermissionsByRoleId(owner_id, role_id, t);
  if (permissions.length === 0) return [];

  const menus = await FlexParam.findAll({ where: { type_param: MENU_TYPE_PARAM, active: true }, transaction: t });
  const menuById = new Map(menus.map((menu) => [menu.id, menu]));
  const granted = new Set(permissions.map((permission) => permission.flex_param_menu_id));

  const isOpen = (menu: FlexParam | undefined): boolean =>
    !!menu && (granted.has(menu.id) || (!!menu.header_id && isOpen(menuById.get(menu.header_id))));

  return menus.filter(isOpen).map((menu) => menu.value_param);
};

/** Menu yang boleh dibuka peminta; null berarti semua (Owner). Selalu dibaca dari database, bukan dari token. */
export const getAllowedMenus = async (requester: Requester, t?: Transaction): Promise<string[] | null> => {
  if (requester.role === OWNER_ROLE) return null;
  if (requester.api_access) return requester.api_access.menus;

  const user = await findRequesterUser(requester, t);
  if (!user?.header_id) return [];
  const { header_id } = user;

  // id role dipakai lebih dulu, karena nama role bisa diganti owner
  const karyawan = await findRequesterKaryawan(requester, t);
  const role_id =
    karyawan?.flex_params_role_id ?? (await findDuplicateFlexParam(ROLE_TYPE_PARAM, user.role, header_id, t))?.id;

  return role_id ? oncePerRequest(requester, `role:${role_id}`, () => getRoleMenus(header_id, role_id, t)) : [];
};

/** Id cabang yang boleh dikelola peminta; null berarti semua cabang usahanya (Owner). */
export const getAllowedBranchIds = async (requester: Requester, t?: Transaction): Promise<string[] | null> => {
  if (requester.role === OWNER_ROLE) return null;
  if (requester.api_access) return requester.api_access.branch_ids;

  const karyawan = await findRequesterKaryawan(requester, t);
  if (karyawan) return oncePerRequest(requester, 'branches', () => findKaryawanBranchIds(karyawan.id, t));

  // akun pengelola cabang tidak punya data karyawan, cabangnya ada di users.company_id
  const user = await findRequesterUser(requester, t);
  return user?.company_id ? [user.company_id] : [];
};

/** Kondisi query untuk data per cabang, digabung lewat Op.and supaya tidak menimpa filter dari client. */
export const branchCondition = async (requester: Requester, column: string, t?: Transaction): Promise<WhereOptions> => {
  const branchIds = await getAllowedBranchIds(requester, t);
  return branchIds ? { [column]: { [Op.in]: branchIds } } : {};
};

/**
 * Kondisi query daftar milik satu usaha: cabang yang diminta (company_id), atau semua cabang yang boleh
 * dikelola peminta kalau tidak diisi.
 */
export const branchScope = async (
  requester: Requester,
  owner_id: string,
  company_id: string | null | undefined,
  t: Transaction
): Promise<WhereOptions> => {
  if (!company_id) return { owner_id, ...(await branchCondition(requester, 'company_id', t)) };
  assertUuid(company_id, 'company_id', 'Cabang');
  await assertBranchAccess(requester, company_id, t);
  return { owner_id, company_id };
};

/** Data cabang lain diperlakukan seperti tidak ada, sama seperti data usaha lain. */
export const assertBranchAccess = async (
  requester: Requester,
  company_id: string | null,
  t: Transaction,
  message = 'Cabang tidak ditemukan'
): Promise<void> => {
  const branchIds = await getAllowedBranchIds(requester, t);
  if (branchIds && (!company_id || !branchIds.includes(company_id))) throw new NotFoundError(message);
};

/**
 * Cabang pemilik data baru. Tanpa company_id: Pusat, atau cabang pertama yang boleh dikelola peminta
 * kalau Pusat bukan bagiannya.
 */
export const resolveBranch = async (
  requester: Requester,
  owner_id: string,
  company_id: string | null | undefined,
  t: Transaction
): Promise<Company> => {
  if (!company_id) {
    const [branchIds, pusat] = [await getAllowedBranchIds(requester, t), await findPusatByOwner(owner_id, t)];
    if (pusat && (!branchIds || branchIds.includes(pusat.id))) return pusat;
    if (!branchIds?.[0]) throw new BadRequestError('Validasi gagal', [{ field: 'company_id', message: 'Cabang wajib dipilih' }]);
    company_id = branchIds[0];
  }

  const company = await findCompanyById(assertUuid(company_id, 'company_id', 'Cabang'), t);
  if (!company || company.owner_id !== owner_id) throw new NotFoundError('Cabang tidak ditemukan');
  await assertBranchAccess(requester, company.id, t);
  return company;
};

/** Produk, promo, kategori, dan data Pemasaran tetap di cabang tempat dibuat, karena saling terhubung di cabang itu. */
export const assertSameBranch = (current: string | null, input: string | null | undefined): void => {
  if (input && input !== current) {
    throw new BadRequestError('Validasi gagal', [{ field: 'company_id', message: 'Cabang tidak dapat diubah setelah dibuat' }]);
  }
};

/** Karyawan tidak bisa memberi (atau mengatur orang yang punya) akses melebihi aksesnya sendiri. */
export const assertCanGrant = async (
  requester: Requester,
  target: { owner_id: string; role_id?: string | null; branch_ids: string[] },
  t: Transaction
): Promise<void> => {
  const [menus, branchIds] = await Promise.all([getAllowedMenus(requester, t), getAllowedBranchIds(requester, t)]);

  if (branchIds && target.branch_ids.some((id) => !branchIds.includes(id))) {
    throw new ForbiddenError('Karyawan ini punya akses ke cabang yang tidak Anda kelola. Minta Owner yang mengaturnya.');
  }
  if (menus && target.role_id) {
    const { owner_id, role_id } = target;
    const targetMenus = await oncePerRequest(requester, `role:${role_id}`, () => getRoleMenus(owner_id, role_id, t));
    if (targetMenus.some((menu) => !menus.includes(menu))) {
      throw new ForbiddenError('Role ini punya akses melebihi akses Anda. Minta Owner yang mengaturnya.');
    }
  }
};
