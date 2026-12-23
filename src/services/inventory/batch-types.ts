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
  notes?: string | null;
  items?: BatchItemInput[];
}

// items tidak dikirim = tidak berubah. dikirim = sync penuh
export interface UpdateBatchInput {
  name?: string;
  unit_id?: string;
  stock?: number | string;
  notes?: string | null;
  items?: BatchItemInput[];
}
