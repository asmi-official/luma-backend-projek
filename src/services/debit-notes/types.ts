/** Multipart kalau ada file `proof`, jadi `items` boleh berupa teks JSON. type kosong = klaim promo atau bonus */
export interface DebitNoteInput {
  type?: unknown;
  trade_promo_id?: unknown;
  /** Pemakaian promo (id di trade_promo_usages) yang diklaim */
  usage_ids?: unknown;
  purchase_order_id?: unknown;
  /** Salah harga: [{ item_id, price }]. price per satuan yang dibeli; kosong = memakai harga kesepakatan */
  items?: unknown;
  /** Biaya: kesepakatannya, kosong kalau belum ada */
  supplier_agreement_id?: unknown;
  /** Biaya: Pengeluaran yang ditagih */
  expense_id?: unknown;
  description?: unknown;
}

export interface DebitNoteListQuery {
  company_id?: string;
  search?: string;
  stage?: string;
  type?: string;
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
