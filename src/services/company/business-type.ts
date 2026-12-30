import type { Transaction } from 'sequelize';
import { ConflictError, invalid } from '../../utils/app-error';
import { assertUuid } from '../../utils/quantity';
import type Company from './model';
import { findCompanyById } from './repository';
import { BUSINESS_TYPE_PARAM } from '../flex-params/model';
import { findFirstSharedFlexParam, findFlexParamById, findFlexParamsByIdsAndType } from '../flex-params/repository';

/** Nama di flex_params BUSINESS_TYPE untuk cabang yang hanya memasok usaha lain */
const SUPPLY_ONLY = 'Supply Chain';
const BOTH = 'Keduanya';

/** Cabang yang menjual lewat Kasir dan menu QR */
export const sellsDirectly = async ({ business_type_id }: { business_type_id: string }, t: Transaction): Promise<boolean> =>
  (await findFlexParamById(business_type_id, t))?.value_param !== SUPPLY_ONLY;

/** Cabang yang punya menu Supply Chain: Sales Order, Purchase Order, dan Return */
export const hasSupplyMenu = async ({ business_type_id }: { business_type_id: string }, t: Transaction): Promise<boolean> => {
  const name = (await findFlexParamById(business_type_id, t))?.value_param;
  return name === SUPPLY_ONLY || name === BOTH;
};

/**
 * Menu Debit & Credit Note hanya ada di cabang Supply Chain dan Keduanya, jadi yang baru juga hanya dibuat di sana.
 * Yang sudah ada tetap bisa diselesaikan, misalnya penggantian dari supplier setelah jenis usahanya diganti
 */
export const assertSupplyBranch = async (company_id: string, t: Transaction): Promise<void> => {
  const company = await findCompanyById(company_id, t);
  if (!company || !(await hasSupplyMenu(company, t))) {
    throw new ConflictError('Debit & Credit Note hanya untuk cabang Supply Chain atau Keduanya. Ubah Jenis Usaha-nya di menu Cabang.');
  }
};

/** Cabang yang menerima pesanan partai di toko online, dengan tanda apakah juga berjualan eceran */
export const findBulkSellers = async (branches: Company[], t: Transaction) => {
  const ids = [...new Set(branches.map((branch) => branch.business_type_id))];
  const nameById = new Map((await findFlexParamsByIdsAndType(ids, BUSINESS_TYPE_PARAM, t)).map((type) => [type.id, type.value_param]));
  return branches.flatMap((branch) => {
    const name = nameById.get(branch.business_type_id);
    return name === SUPPLY_ONLY || name === BOTH ? [{ ...branch.get(), sells_direct: name === BOTH }] : [];
  });
};

/** Id jenis usaha di flex_params BUSINESS_TYPE. Yang tidak dikirim memakai pilihan pertama, apa pun namanya */
export const resolveBusinessType = async (value: unknown, t: Transaction): Promise<string> => {
  if (value === undefined) {
    const first = await findFirstSharedFlexParam(BUSINESS_TYPE_PARAM, t);
    if (!first) throw new Error(`flex_params ${BUSINESS_TYPE_PARAM} belum ada, jalankan migration`);
    return first.id;
  }

  const id = assertUuid(value, 'business_type_id', 'Jenis usaha');
  const [type] = await findFlexParamsByIdsAndType([id], BUSINESS_TYPE_PARAM, t);
  if (!type) throw invalid('business_type_id', 'Jenis usaha tidak ditemukan');
  return id;
};
