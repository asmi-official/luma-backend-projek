import type { StatusDocument } from './model';

// penyesuaian stok produk atau bahan baku. Draft belum mengubah stok;
// begitu Selesai, stok produk / bahannya langsung bertambah atau berkurang
export interface CreateInventoryInput {
  company_id: string;          // cabang/pusat tempat penyesuaian terjadi
  product_id?: string | null;     // isi salah satu: product_id atau ingredient_id
  ingredient_id?: string | null;
  type_of_adjustment: string;  // 'Tambah Stok' | 'Kurangi Stok'
  stock: number;               // jumlah penyesuaian; bulat untuk produk, boleh pecahan untuk bahan
  reason: string;
  notes?: string | null;
  status_document?: StatusDocument;  // default 'Draft'
}

export interface UpdateInventoryInput {
  company_id?: string;
  product_id?: string | null;
  ingredient_id?: string | null;
  type_of_adjustment?: string;
  stock?: number;
  reason?: string;
  notes?: string | null;
  status_document?: StatusDocument;
}
