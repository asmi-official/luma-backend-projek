import type { BatchItemInput } from '../inventory/types';

export interface PurchaseOrderItemInput {
  name?: unknown;
  quantity?: unknown;
  price?: unknown;
  /** Hanya untuk bahan baru; yang sudah dikenal memakai satuan dan takaran yang tersimpan */
  unit_id?: unknown;
  products?: BatchItemInput[];
}

export interface CreatePurchaseOrderInput {
  company_id?: string;
  supplier_id?: string;
  needed_date?: unknown;
  note?: unknown;
  items?: PurchaseOrderItemInput[];
}

/** Dikirim multipart bersama field file `photo`, jadi items berupa teks JSON */
export interface ReceiveGoodsInput {
  /** [{ item_id, quantity }] dengan item_id = id barang di PO */
  items?: unknown;
  received_by?: unknown;
}

/** Dikirim multipart bersama field file `proof` */
export interface PayPurchaseOrderInput {
  paid_date?: unknown;
}

/** Bukti `proof` (uang kembali dari supplier) wajib kalau PO-nya sudah dibayar */
export interface ClosePurchaseOrderInput {
  reason?: unknown;
}

export interface PurchaseOrderListQuery {
  /** running = barang belum lengkap atau belum dibayar, history = sisanya */
  stage?: string;
  status?: string;
  company_id?: string;
  search?: string;
}

export interface MaterialQuery {
  company_id?: string;
  search?: string;
}
