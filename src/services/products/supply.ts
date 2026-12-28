import { invalid } from '../../utils/app-error';
import type { SupplyInput } from './types';

const MAX_PRICE = 1e10;            // batas DECIMAL(12,2)
const MAX_INTEGER = 2_147_483_647; // batas INTEGER

/** Yang tidak dikirim tetap undefined (tidak diubah), dan yang dikosongkan menjadi null */
const parseOptional = (value: unknown, check: (num: number) => boolean, field: string, message: string): number | null | undefined => {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  const num = Number(value);
  if (!check(num)) throw invalid(field, message);
  return num;
};

const isCount = (num: number): boolean => Number.isInteger(num) && num >= 1 && num <= MAX_INTEGER;

/** Isian untuk pesanan usaha lain. Dari form multipart semua nilainya berupa teks */
export const parseSupply = (input: SupplyInput) => ({
  bulk_price: parseOptional(input.bulk_price, (num) => num > 0 && num < MAX_PRICE, 'bulk_price', 'Harga partai harus lebih dari 0'),
  min_order: parseOptional(input.min_order, isCount, 'min_order', 'Minimal order harus bilangan bulat, paling sedikit 1'),
  lead_time_days: parseOptional(input.lead_time_days, isCount, 'lead_time_days', 'Lama pengerjaan harus bilangan bulat, paling sedikit 1 hari'),
});
