export interface CreateTransactionInput {
  company_id?: string;
  payment_method?: string;   // nama di flex_params PAYMENT_METHODS: TUNAI, QRIS, VA, atau E-WALLET
  bank?: string;             // khusus VA: bca, bni, bri, mandiri, permata, cimb
  ewallet?: string;          // khusus E-WALLET: gopay, shopeepay, ovo
  phone?: string;            // khusus OVO: nomor yang terdaftar di OVO
  items?: { product_id: string; quantity: number }[];
  /** Total yang dilihat kasir; ditolak kalau harga atau promonya sudah berubah */
  total?: number;
  /** Khusus TUNAI: uang dari pelanggan, supaya kembaliannya tercatat */
  cash_received?: number | null;
  /** Shift kasir yang sedang buka, dari layar Kasir */
  shift_id?: string | null;
}

export interface TransactionListQuery {
  search?: string;
  payment_method?: string;
  source?: string;
}

/** open = lunas dan belum sampai ke pelanggan; done = sudah sampai, atau di-refund */
export type CustomerOrderState = 'open' | 'done';

export interface CustomerOrderListQuery {
  order_state?: string;
  company_id?: string;
  search?: string;
}

export type Requester = { user_id: string; role: string; email: string };
