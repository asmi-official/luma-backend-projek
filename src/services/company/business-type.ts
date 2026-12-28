import type { Transaction } from 'sequelize';
import { invalid } from '../../utils/app-error';
import { assertUuid } from '../../utils/quantity';
import { BUSINESS_TYPE_PARAM } from '../flex-params/model';
import { findFirstSharedFlexParam, findFlexParamsByIdsAndType } from '../flex-params/repository';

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
