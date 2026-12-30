export interface TradePromoInput {
  company_id?: string;
  name?: unknown;
  funded_by?: unknown;
  supplier_id?: string;
  form?: unknown;
  value?: unknown;
  product_ids?: unknown;
  min_quantity?: unknown;
  buy_quantity?: unknown;
  free_quantity?: unknown;
  free_product_id?: unknown;
  /** Pengganti free_product_id untuk barang gratis yang bukan produk: { source: 'material', name } atau { source: 'other', name, unit } */
  free_goods?: { source?: unknown; name?: unknown; unit?: unknown };
  budget?: unknown;
  starts_on?: unknown;
  ends_on?: unknown;
  claim_until?: unknown;
  customers?: unknown;
  /** true = simpan dulu tanpa diterbitkan */
  as_draft?: unknown;
}

export interface TradePromoListQuery {
  company_id?: string;
  search?: string;
  stage?: string;
}

/** Jawaban dari link. version = usulan yang sedang dilihat */
export interface AgreementAnswerInput {
  name?: unknown;
  note?: unknown;
  version?: unknown;
}

/** Promo yang dipilih di form Sales Order */
export interface OrderPromoInput {
  trade_promo_id?: unknown;
  /** Kalau limitnya kurang: 'limit' = hanya sebatas sisanya, 'self' = selisihnya ditanggung sendiri (Owner) */
  over_limit?: unknown;
}
