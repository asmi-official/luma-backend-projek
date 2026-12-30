export interface AgreedPriceInput {
  name?: unknown;
  /** Rupiah per satuan besar kalau pack_unit dan pack_size diisi */
  price?: unknown;
  pack_unit?: unknown;
  pack_size?: unknown;
  /** Hanya untuk barang yang belum pernah dibeli */
  unit_id?: unknown;
}

/** Dikirim multipart kalau ada file `proof`, jadi `prices` boleh berupa teks JSON */
export interface SupplierAgreementInput {
  company_id?: string;
  kind?: unknown;
  supplier_id?: unknown;
  /** Hanya untuk biaya: "Ongkir ke gudang" */
  name?: unknown;
  prices?: unknown;
  max_amount?: unknown;
  starts_on?: unknown;
  ends_on?: unknown;
  /** true = simpan dulu tanpa dikirim ke supplier */
  as_draft?: unknown;
}
