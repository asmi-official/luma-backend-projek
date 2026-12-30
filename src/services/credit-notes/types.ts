export interface CreditNoteInput {
  type?: unknown;
  sales_order_id?: unknown;
  /** Harga kemahalan: [{ item_id, price }], harga yang benar per satuan di SO */
  items?: unknown;
  /** Potongan menyusul dan biaya: jumlahnya dalam rupiah */
  amount?: unknown;
  /** Penjelasan untuk customer */
  description?: unknown;
  /** Kalau sebagian tidak bisa memotong tagihan: 'balance' (saldo) atau 'transfer' */
  excess_use?: unknown;
}

export interface CreditNoteListQuery {
  company_id?: string;
  search?: string;
  stage?: string;
  type?: string;
}

export interface OrderChoiceQuery {
  company_id?: string;
  search?: string;
}

export interface BalanceQuery {
  company_id?: string;
  customer_phone?: string;
}

export interface CustomerAnswerInput {
  name?: unknown;
  version?: unknown;
  note?: unknown;
  /** Rekening customer, kalau sebagiannya ditransfer */
  account?: unknown;
}
