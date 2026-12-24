export interface CreateTransactionInput {
  company_id?: string;
  payment_method?: string;   // nama di flex_params PAYMENT_METHODS: TUNAI, QRIS, atau VA
  bank?: string;             // khusus VA: bca, bni, bri, mandiri, permata, cimb
  items?: { product_id: string; quantity: number }[];
  /** Total yang dilihat kasir; ditolak kalau harga atau promonya sudah berubah */
  total?: number;
}

export interface TransactionListQuery {
  search?: string;
  payment_method?: string;
  source?: string;
}

export type Requester = { user_id: string; role: string; email: string };
