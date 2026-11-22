import type { PurchaseStatus } from './model';

// 1 baris barang di form "Barang yang Dibeli".
// subtotal tidak dikirim client — dihitung server dari quantity x unit_price
export interface PurchaseItemInput {
  item_name: string;
  product_id?: string | null;   // terisi kalau barangnya produk terdaftar
  quantity: number | string;
  unit: string;
  unit_price: number | string;
}

export interface CreatePurchaseInput {
  purchase_date: string;        // 'YYYY-MM-DD'
  company_id: string;
  supplier_name?: string | null;
  note?: string | null;
  status?: PurchaseStatus;      // default 'Draft'
  attachment_id?: string | null;
  attachment_url?: string | null;
  items: PurchaseItemInput[];   // wajib minimal 1
}

// items tidak dikirim = rincian dibiarkan apa adanya.
// dikirim = sync penuh, rincian lama diganti seluruhnya
export interface UpdatePurchaseInput {
  purchase_date?: string;
  company_id?: string;
  supplier_name?: string | null;
  note?: string | null;
  status?: PurchaseStatus;
  attachment_id?: string | null;
  attachment_url?: string | null;
  items?: PurchaseItemInput[];
}
