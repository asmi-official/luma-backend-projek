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
