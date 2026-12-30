// 1 produk yang memakai stok masuk ini, beserta takaran per 1 produk
export interface BatchItemInput {
  product_id: string;
  quantity: number | string;
  unit_id: string;
}

export interface CreateBatchInput {
  company_id: string;
  name: string;            // nama yang sama = barang yang sama, mis. Beras yang dibelanjakan lagi
  unit_id: string;
  stock: number | string;
  total_cost?: number | string | null; // total di nota, untuk modal produk. null = belum tahu
  notes?: string | null;
  items: BatchItemInput[]; // minimal 1, setiap produk hanya sekali
}

// items tidak dikirim = tidak berubah. dikirim = sync penuh, tetap minimal 1
export interface UpdateBatchInput {
  name?: string;
  unit_id?: string;
  stock?: number | string;
  total_cost?: number | string | null; // tidak dikirim = harga per satuannya tetap
  notes?: string | null;
  items?: BatchItemInput[];
}
