// 1 produk yang memakai bahan ini, beserta takaran per 1 produk terjual
export interface IngredientProductInput {
  product_id: string;
  quantity: number | string;
  unit_id: string;
}

export interface CreateIngredientInput {
  name: string;
  unit_id: string;
  stock?: number | string;   // stok awal, default 0
  products?: IngredientProductInput[];
}

// stok tidak bisa diubah di sini: lewat penyesuaian di /api/inventories, supaya selalu ada catatannya.
// products tidak dikirim = takaran dibiarkan. dikirim = sync penuh
export interface UpdateIngredientInput {
  name?: string;
  unit_id?: string;
  products?: IngredientProductInput[];
}
