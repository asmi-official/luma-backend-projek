import { invalid } from '../../utils/app-error';

/** Persen pajak yang ditambahkan di Kasir, 0 sampai 100 dengan paling banyak dua angka di belakang koma */
export const parseTaxRate = (value: unknown): number => {
  const text = typeof value === 'number' || typeof value === 'string' ? String(value).trim() : '';
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(text) || Number(text) > 100) {
    throw invalid('tax_rate', 'Pajak harus angka 0 sampai 100, paling banyak 2 angka di belakang koma');
  }
  return Number(text);
};
