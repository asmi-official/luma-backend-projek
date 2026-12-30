/** Untuk cabang yang memasok usaha lain (Supply Chain atau Keduanya). Semuanya boleh kosong */
export interface SupplyInput {
  bulk_price?: number | string | null;
  /** Satuan besar: nama dan isinya dikirim bersama, kosongkan keduanya untuk menghapusnya */
  pack_unit?: string | null;
  pack_size?: number | string | null;
  pack_price?: number | string | null;   // harga partai per satuan besar
  min_order?: number | string | null;    // dalam satuan kecil
  lead_time_days?: number | string | null;
}

export interface CreateProductInput extends SupplyInput {
  company_id?: string;   // cabang pemilik, default Pusat
  name: string;
  category: string;
  category_id: string;
  unit: string;
  cost_price: number;
  auto_cost?: boolean;       // true = harga modal dihitung dari bahan; cost_price dipakai selama belum bisa dihitung
  extra_cost?: number | string;   // biaya lain per 1 produk, untuk auto_cost
  sell_price?: number;   // kosong untuk produk yang hanya dijual partai
  stock?: number;
  made_to_order?: boolean;   // true = dibuat saat dipesan, stock diabaikan
  description?: string;
  active?: boolean;
}

export interface UpdateProductInput extends SupplyInput {
  company_id?: string;   // tidak bisa diubah
  name?: string;
  category?: string;
  category_id?: string | null;
  unit?: string;
  cost_price?: number;       // diabaikan selama auto_cost
  auto_cost?: boolean;
  extra_cost?: number | string;
  sell_price?: number;
  stock?: number;
  stock_reason?: string;     // alasan koreksi, wajib kalau stok produk yang punya bahan diubah
  made_to_order?: boolean;   // true = dibuat saat dipesan, stock diabaikan
  description?: string;
  active?: boolean;
}

export interface CopyProductsInput {
  from_company_id: string;
  company_ids: string[];    // cabang tujuan
  product_ids?: string[];   // tidak dikirim = semua produk cabang asal
  update_existing?: boolean; // produk yang sudah ada disamakan dengan asalnya, default dilewati
  update_price?: boolean;    // harga produk yang sudah ada ikut disamakan, default tetap harga cabangnya
}

export interface AutoCostInput {
  company_id?: string;
  product_ids?: unknown;
}
