import type { StatusDocument } from './model';

// riwayat penyesuaian stok. tidak mengubah products.stock —
// tabel ini murni catatan, stok produk diatur lewat endpoint produk
export interface CreateInventoryInput {
  company_id: string;          // cabang/pusat tempat penyesuaian terjadi
  product_id: string;
  type_of_adjustment: string;  // label bebas dari frontend
  stock: number;               // jumlah penyesuaian, minimal 0
  reason: string;
  notes?: string | null;
  status_document?: StatusDocument;  // default 'Draft'
}

export interface UpdateInventoryInput {
  company_id?: string;
  product_id?: string;
  type_of_adjustment?: string;
  stock?: number;
  reason?: string;
  notes?: string | null;
  status_document?: StatusDocument;
}
