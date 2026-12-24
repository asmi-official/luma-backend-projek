import { invalid } from '../../utils/app-error';
import { wibDate } from '../../utils/time';
import type { CreatePromoInput, PromoProductInput, UpdatePromoInput } from './types';

// pesan isian discount_value untuk tiap tipe diskon.
// harga spesial juga disimpan di discount_value, tidak ada kolom terpisah
const DISCOUNT_MESSAGES: Record<CreatePromoInput['discount_type'], { required: string; negative: string }> = {
  percentage: {
    required: 'Nilai diskon persentase wajib diisi',
    negative: 'Diskon persentase tidak boleh negatif',
  },
  fixed: {
    required: 'Nilai diskon nominal wajib diisi',
    negative: 'Diskon nominal tidak boleh negatif',
  },
  special_price: {
    required: 'Harga spesial wajib diisi untuk tipe harga spesial',
    negative: 'Harga spesial tidak boleh negatif',
  },
};

export const assertDiscount = (input: CreatePromoInput | UpdatePromoInput, isCreate: boolean): void => {
  const { discount_type, discount_value } = input;
  if (!discount_type) {
    if (isCreate) throw invalid('discount_type', 'Tipe diskon wajib diisi');
    return;
  }

  const messages = DISCOUNT_MESSAGES[discount_type];
  if (!messages) return;
  if (discount_value === undefined || discount_value === null) {
    if (isCreate) throw invalid('discount_value', messages.required);
    return;
  }
  if (discount_type === 'percentage' && Number(discount_value) > 100) {
    throw invalid('discount_value', 'Diskon persentase tidak boleh lebih dari 100%');
  }
  if (Number(discount_value) < 0) throw invalid('discount_value', messages.negative);
};

// tanggal dibandingkan sebagai string: format 'YYYY-MM-DD' sudah urut
// secara leksikografis, jadi tidak perlu Date yang rawan geser timezone
export const assertStartNotPast = (start_date: string): void => {
  const today = wibDate(new Date());
  if (start_date < today) throw invalid('start_date', 'Tanggal mulai tidak boleh sebelum hari ini');
};

export const assertPeriod = (start_date: string, end_date: string): void => {
  if (end_date < start_date) throw invalid('end_date', 'Tanggal selesai tidak boleh sebelum tanggal mulai');
};

// promo tanpa produk tidak ada gunanya
export const assertHasProducts = (products: PromoProductInput[] | undefined): void => {
  if (!Array.isArray(products) || products.length === 0) {
    throw invalid('products', 'Produk promo wajib diisi minimal 1');
  }
};
