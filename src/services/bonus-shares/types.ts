export interface ShareBonusInput {
  /** Salah satu: sales_order_id, atau customer_name dan customer_phone kalau SO-nya belum ada */
  sales_order_id?: unknown;
  customer_name?: unknown;
  customer_phone?: unknown;
  /** item_id = barang di PO, quantity dalam satuan stoknya */
  items?: { item_id?: unknown; quantity?: unknown }[];
  /** Potongan harga dalam rupiah */
  amount?: unknown;
}

export interface WaitingShareQuery {
  company_id?: string;
  customer_phone?: string;
}
