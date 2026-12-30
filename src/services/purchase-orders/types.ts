import type { PaymentTermsInput } from '../payment-terms/terms';
import type { BatchItemInput } from '../inventory/types';

export interface PurchaseOrderItemInput {
  name?: unknown;
  /** Per satuan besar kalau pack_unit dan pack_size diisi: 10 karton dengan harga per karton */
  quantity?: unknown;
  price?: unknown;
  pack_unit?: unknown;
  /** Isi 1 satuan besar di PO ini, boleh berbeda di tiap PO */
  pack_size?: unknown;
  /** Hanya untuk bahan baru; yang sudah dikenal memakai satuan dan takaran yang tersimpan */
  unit_id?: unknown;
  products?: BatchItemInput[];
  /** Bonus dari supplier: price diabaikan, dan boleh bernama sama dengan barang yang dibeli */
  is_bonus?: unknown;
}

export interface CreatePurchaseOrderInput extends PaymentTermsInput {
  company_id?: string;
  supplier_id?: string;
  needed_date?: unknown;
  note?: unknown;
  items?: PurchaseOrderItemInput[];
  /** Potongan harga dari supplier untuk seluruh PO, dalam rupiah */
  discount_amount?: unknown;
}

/** Dikirim multipart bersama field file `photo` (dan `reject_photo` kalau ada yang ditolak), jadi items berupa teks JSON */
export interface ReceiveGoodsInput {
  /**
   * [{ item_id, quantity, rejected, reject_reason, extra }] dengan item_id = id barang di PO dan quantity = semua yang datang.
   * extra ('return' atau 'bonus') wajib kalau yang baik melebihi sisa pesanan. Barang pengganti return cukup item_id dan quantity
   */
  items?: unknown;
  received_by?: unknown;
}

/** Dikirim multipart bersama field file `proof` */
export interface PayPurchaseOrderInput {
  paid_date?: unknown;
  /** Jumlah yang dilihat di form, untuk memastikan tagihannya belum berubah */
  amount?: unknown;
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
