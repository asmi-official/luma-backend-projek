export interface DebitNoteInput {
  trade_promo_id?: unknown;
  /** Pemakaian promo (id di trade_promo_usages) yang diklaim */
  usage_ids?: unknown;
}

export interface DebitNoteListQuery {
  company_id?: string;
  search?: string;
  stage?: string;
}

/** Multipart, jadi angkanya bisa berupa teks */
export interface RepaymentInput {
  name?: unknown;
  method?: unknown;
  amount?: unknown;
  quantity?: unknown;
  purchase_order_id?: unknown;
  sent_on?: unknown;
}

export interface AcceptRepaymentInput {
  /** Uang yang benar-benar masuk; untuk transfer saja */
  amount?: unknown;
  /** Barang yang datang dalam kondisi baik; untuk ganti barang saja */
  quantity?: unknown;
}
