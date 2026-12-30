import type { DeliveryOrderStatus } from './model';

/** running = POD-nya belum selesai: masih di jalan, atau fotonya belum dicek */
export type DeliveryStage = Exclude<DeliveryOrderStatus, 'shipping'> | 'running';

export interface DeliveryListQuery {
  status?: string;
  company_id?: string;
  search?: string;
}

/** Isian saat DO diterima atau dibatalkan. Lewat multipart, items berupa teks JSON */
export interface DeliveryOutcomeInput {
  /** [{ item_id, received, returned }]; saat dibatalkan cukup { item_id, returned }. returned = kembali ke gudang dan masih baik */
  items?: unknown;
  reason?: unknown;
  /** Hanya saat dibatalkan, untuk produk yang dibuat saat dipesan */
  is_made?: unknown;
}

export interface CreateDeliveryOrderInput {
  /** item_id = id produk di Sales Order */
  items?: { item_id: string; quantity: number }[];
  recipient_name?: string;
  address?: string;
  /** Nama driver, atau anggota tim yang membawa */
  sender_name?: string;
  /** Jasa angkut, mis. Grab. Kosong = dikirim tim sendiri; kalau diisi, semua isian di bawah ini wajib */
  courier?: string;
  driver_phone?: string;
  vehicle_no?: string;
  shipping_paid_by?: 'company' | 'customer';
  /** Wajib kalau ditanggung penjual */
  shipping_cost?: number;
}
