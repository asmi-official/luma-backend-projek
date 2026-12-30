import { invalid } from '../../utils/app-error';
import { parseText } from '../sales-orders/validation';
import type Product from './model';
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

const MAX_PACK_PRICE = 1e12; // batas DECIMAL(14,2)
const MAX_PACK_UNIT = 50;

type CurrentPack = Pick<Product, 'unit'> & Partial<Pick<Product, 'pack_unit' | 'pack_size' | 'pack_price'>>;

/** Nama dan isinya selalu berpasangan, dan harganya ikut hilang kalau satuan besarnya dihapus */
const parsePack = (input: SupplyInput & { unit?: string }, current: CurrentPack) => {
  if (input.pack_unit === undefined && input.pack_size === undefined && input.pack_price === undefined) return {};
  const pack_unit = input.pack_unit === undefined ? current.pack_unit ?? null : parseText(input.pack_unit, 'pack_unit', 'Nama satuan besar', MAX_PACK_UNIT);
  const size = parseOptional(input.pack_size, (num) => isCount(num) && num > 1, 'pack_size', 'Isi satuan besar harus bilangan bulat, paling sedikit 2');
  const price = parseOptional(input.pack_price, (num) => num > 0 && num < MAX_PACK_PRICE, 'pack_price', 'Harga satuan besar harus lebih dari 0');
  const pack_size = size === undefined ? current.pack_size ?? null : size;
  const pack_price = price === undefined ? current.pack_price ?? null : price;

  if (!pack_unit) {
    if (size) throw invalid('pack_unit', 'Nama satuan besar wajib diisi');
    if (price) throw invalid('pack_price', 'Isi satuan besarnya dulu');
    return { pack_unit: null, pack_size: null, pack_price: null };
  }
  if (!pack_size) throw invalid('pack_size', `Isi 1 ${pack_unit} wajib diisi`);
  if (pack_unit.toLowerCase() === (input.unit ?? current.unit).toLowerCase()) throw invalid('pack_unit', 'Satuan besar harus berbeda dari satuannya');
  return { pack_unit, pack_size, pack_price };
};

/** Isian untuk pesanan usaha lain. Dari form multipart semua nilainya berupa teks */
export const parseSupply = (input: SupplyInput & { unit?: string }, current: CurrentPack) => ({
  bulk_price: parseOptional(input.bulk_price, (num) => num > 0 && num < MAX_PRICE, 'bulk_price', 'Harga partai harus lebih dari 0'),
  min_order: parseOptional(input.min_order, isCount, 'min_order', 'Minimal order harus bilangan bulat, paling sedikit 1'),
  lead_time_days: parseOptional(input.lead_time_days, isCount, 'lead_time_days', 'Lama pengerjaan harus bilangan bulat, paling sedikit 1 hari'),
  ...parsePack(input, current),
});
