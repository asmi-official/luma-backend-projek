import { BadRequestError } from './app-error';

// jumlah stok bahan disimpan NUMERIC(18,6). dibulatkan ke 6 desimal supaya
// sisa hitungan float (0.1 + 0.2) tidak ikut tersimpan atau membuat stok terlihat kurang
export const roundQuantity = (value: number): number => Math.round(value * 1e6) / 1e6;

/** Rupiah dengan 2 desimal, seperti kolom harga di database */
export const roundMoney = (value: number): number => Math.round(value * 100) / 100;

export const formatQuantity = (value: number): string =>
  value.toLocaleString('id-ID', { maximumFractionDigits: 6 });

// jumlah dari body bisa berupa string. minimalnya 0, atau di atas 0 kalau positive
export const parseQuantity = (value: unknown, field: string, { positive = false } = {}): number => {
  const num = value === '' || value === null || value === undefined ? NaN : roundQuantity(Number(value));

  if (!Number.isFinite(num)) {
    throw new BadRequestError('Validasi gagal', [{ field, message: 'Jumlah harus berupa angka' }]);
  }
  if (positive ? num <= 0 : num < 0) {
    throw new BadRequestError('Validasi gagal', [
      { field, message: positive ? 'Jumlah harus lebih dari 0' : 'Jumlah tidak boleh negatif' },
    ]);
  }
  // batas aman NUMERIC(18,6)
  if (num >= 1e12) {
    throw new BadRequestError('Validasi gagal', [{ field, message: 'Jumlah terlalu besar' }]);
  }

  return num;
};

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isUuid = (value: unknown): value is string => typeof value === 'string' && UUID_PATTERN.test(value);

export const assertUuid = (value: unknown, field: string, label: string): string => {
  if (!isUuid(value)) {
    throw new BadRequestError('Validasi gagal', [{ field, message: `${label} tidak valid` }]);
  }
  return value;
};
