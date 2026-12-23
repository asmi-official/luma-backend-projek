import type { SalePaymentMethod } from './model';

export interface CreateSaleInput {
  client_reference: string;   // uuid baru per pembayaran, sama saat dikirim ulang
  payment_method: SalePaymentMethod;
  // total yang ditampilkan ke pelanggan. ditolak kalau tidak sama dengan hitungan server,
  // mis. harga produk berubah saat pesanan masih di keranjang
  total: number;
  items: { product_id: string; quantity: number }[];
}
