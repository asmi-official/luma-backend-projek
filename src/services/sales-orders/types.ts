import type { PaymentTermsInput } from '../payment-terms/terms';
import type { OrderPromoInput } from '../trade-promos/types';
import type { SalesOrderStatus } from './model';

/** history = sudah dikirim, ditolak, atau dibatalkan; checking = bukti transfernya belum dijawab */
export type SalesOrderStage = SalesOrderStatus | 'history' | 'checking';

/** Satu produk boleh dibeli per satuan besar dan satuan kecil sekaligus */
export interface OrderItemInput {
  product_id: string;
  /** Satuan kecil yang lepas; boleh kosong kalau packs diisi */
  quantity?: number;
  /** Jumlah satuan besar, misalnya 10 karton */
  packs?: number;
  /** Isi satuan besar yang dilihat pemesan, wajib kalau packs diisi */
  pack_size?: number;
}

export interface CreateSalesOrderInput {
  shop_id?: string;
  buyer_name?: string;
  contact_name?: string;
  contact_phone?: string;
  address?: string;
  customer_po_no?: string;
  note?: string;
  items?: OrderItemInput[];
  /** Total yang dilihat pembeli di keranjang */
  total?: number;
}

export interface SalesOrderListQuery {
  status?: string;
  company_id?: string;
  search?: string;
}

/** Menerima pesanan toko online: cara bayarnya, dan jatah bonus PO yang dipasang sebelum invoice terkirim */
export interface ConfirmSalesOrderInput extends PaymentTermsInput {
  deposit_refundable?: unknown;
  bonus_share_ids?: unknown;
  /** Saldo credit note customer ini yang dipakai */
  credit_note_ids?: unknown;
}

/** SO yang dibuat admin untuk customer yang memesan lewat chat atau telepon */
export interface CreateAdminSalesOrderInput extends PaymentTermsInput, OrderPromoInput {
  /** Wajib untuk DP: true = DP kembali kalau customer batal, false = hangus */
  deposit_refundable?: unknown;
  company_id?: string;
  customer_name?: string;
  customer_phone?: string;
  address?: string;
  customer_po_no?: string;
  note?: string;
  items?: OrderItemInput[];
  /** Bonus dan potongan dari PO yang disimpan untuk customer ini */
  bonus_share_ids?: unknown;
  /** Saldo credit note customer ini yang dipakai, sesudah promo dan potongan dari PO */
  credit_note_ids?: unknown;
  /** Total yang dilihat admin di form, sebelum potongan dari bonus_share_ids dan saldo */
  total?: number;
}
