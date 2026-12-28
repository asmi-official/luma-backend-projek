import type { Transaction } from 'sequelize';
import { invalid } from '../../utils/app-error';
import { assertUuid } from '../../utils/quantity';
import { BUSINESS_TYPE_PARAM } from '../flex-params/model';
import { findFlexParamIdsByName, findFlexParamsByIdsAndType } from '../flex-params/repository';

const DEFAULT_BUSINESS_TYPE = 'UMKM';

/** Id jenis usaha di flex_params BUSINESS_TYPE. Yang tidak dikirim dianggap UMKM */
export const resolveBusinessType = async (value: unknown, t: Transaction): Promise<string> => {
  if (value === undefined) {
    const [id] = await findFlexParamIdsByName(BUSINESS_TYPE_PARAM, [DEFAULT_BUSINESS_TYPE], t);
    if (!id) throw new Error(`flex_params ${BUSINESS_TYPE_PARAM} ${DEFAULT_BUSINESS_TYPE} belum ada, jalankan migration`);
    return id;
  }

  const id = assertUuid(value, 'business_type_id', 'Jenis usaha');
  const [type] = await findFlexParamsByIdsAndType([id], BUSINESS_TYPE_PARAM, t);
  if (!type) throw invalid('business_type_id', 'Jenis usaha tidak ditemukan');
  return id;
};
