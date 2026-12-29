import type { PaymentTermsInput } from '../payment-terms/terms';
import type { SalesOrderStatus } from './model';

/** history = sudah dikirim, ditolak, atau dibatalkan; checking = bukti transfernya belum dijawab */
export type SalesOrderStage = SalesOrderStatus | 'history' | 'checking';

export interface CreateSalesOrderInput {
  shop_id?: string;
  buyer_name?: string;
  contact_name?: string;
  contact_phone?: string;
  address?: string;
  customer_po_no?: string;
  note?: string;
  items?: { product_id: string; quantity: number }[];
  /** Total yang dilihat pembeli di keranjang */
  total?: number;
}

export interface SalesOrderListQuery {
  status?: string;
  company_id?: string;
  search?: string;
}

/** SO yang dibuat admin untuk customer yang memesan lewat chat atau telepon */
export interface CreateAdminSalesOrderInput extends PaymentTermsInput {
  /** Wajib untuk DP: true = DP kembali kalau customer batal, false = hangus */
  deposit_refundable?: unknown;
  company_id?: string;
  customer_name?: string;
  customer_phone?: string;
  address?: string;
  customer_po_no?: string;
  note?: string;
  items?: { product_id: string; quantity: number }[];
  /** Total yang dilihat admin di form */
  total?: number;
}
