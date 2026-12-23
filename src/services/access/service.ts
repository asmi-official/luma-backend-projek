import { Op, Transaction, WhereOptions } from 'sequelize';
import { OWNER_ROLE } from '../users/model';
import { findUserById } from '../users/repository';
import { findKaryawanByUserId } from '../karyawan/repository';
import { findKaryawanBranchIds } from '../karyawan-branches/repository';
import { findDuplicateFlexParam } from '../flex-params/repository';
import FlexParam from '../flex-params/model';
import { findRoleMenuPermissionsByRoleId } from '../role-menu-permissions/repository';
import { BadRequestError, ForbiddenError, NotFoundError } from '../../utils/app-error';

type Requester = { user_id: string; role: string };

const MENU_TYPE_PARAM = 'MENU_APP_LUMA';
const ROLE_TYPE_PARAM = 'ROLE_OWNER';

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

  const user = await findUserById(requester.user_id, t);
  if (!user?.header_id) return [];

  // id role dipakai lebih dulu, karena nama role bisa diganti owner
  const karyawan = await findKaryawanByUserId(user.id, t);
  const role_id =
    karyawan?.flex_params_role_id ?? (await findDuplicateFlexParam(ROLE_TYPE_PARAM, user.role, user.header_id, t))?.id;

  return role_id ? getRoleMenus(user.header_id, role_id, t) : [];
};

/** Id cabang yang boleh dikelola peminta; null berarti semua cabang usahanya (Owner). */
export const getAllowedBranchIds = async (requester: Requester, t?: Transaction): Promise<string[] | null> => {
  if (requester.role === OWNER_ROLE) return null;

  const karyawan = await findKaryawanByUserId(requester.user_id, t);
  if (karyawan) return findKaryawanBranchIds(karyawan.id, t);

  // akun pengelola cabang tidak punya data karyawan, cabangnya ada di users.company_id
  const user = await findUserById(requester.user_id, t);
  return user?.company_id ? [user.company_id] : [];
};

/** Kondisi query untuk data per cabang, digabung lewat Op.and supaya tidak menimpa filter dari client. */
export const branchCondition = async (requester: Requester, column: string, t?: Transaction): Promise<WhereOptions> => {
  const branchIds = await getAllowedBranchIds(requester, t);
  return branchIds ? { [column]: { [Op.in]: branchIds } } : {};
};

/** Data cabang lain diperlakukan seperti tidak ada, sama seperti data usaha lain. */
export const assertBranchAccess = async (
  requester: Requester,
  company_id: string,
  t: Transaction,
  message = 'Cabang tidak ditemukan'
): Promise<void> => {
  const branchIds = await getAllowedBranchIds(requester, t);
  if (branchIds && !branchIds.includes(company_id)) throw new NotFoundError(message);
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
    const targetMenus = await getRoleMenus(target.owner_id, target.role_id, t);
    if (targetMenus.some((menu) => !menus.includes(menu))) {
      throw new ForbiddenError('Role ini punya akses melebihi akses Anda. Minta Owner yang mengaturnya.');
    }
  }
};
