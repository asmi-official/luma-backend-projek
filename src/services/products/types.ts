export interface CreateProductInput {
  company_id?: string;   // cabang pemilik, default Pusat
  name: string;
  category: string;
  category_id: string;
  unit: string;
  cost_price: number;
  sell_price: number;
  stock: number;
  description?: string;
  active?: boolean;
}

export interface UpdateProductInput {
  company_id?: string;   // tidak bisa diubah
  name?: string;
  category?: string;
  category_id?: string | null;
  unit?: string;
  cost_price?: number;
  sell_price?: number;
  stock?: number;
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
