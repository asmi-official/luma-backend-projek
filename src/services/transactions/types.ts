export interface CreateTransactionInput {
  company_id?: string;
  payment_method?: string;   // nama di flex_params PAYMENT_METHODS: TUNAI atau QRIS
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
