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
