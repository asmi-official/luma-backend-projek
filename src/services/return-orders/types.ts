/** Dikirim multipart bersama field file `photo`, jadi items berupa teks JSON */
export interface CreateReturnOrderInput {
  /** damaged (bawaan) butuh delivery_order_id dan foto; unfulfilled butuh sales_order_id */
  kind?: string;
  delivery_order_id?: string;
  sales_order_id?: string;
  /** [{ item_id, quantity }] dengan item_id = id produk di Sales Order */
  items?: unknown;
  reason?: string;
  resolution?: string;
  /** Khusus barang rusak; kosong = seharga barangnya */
  refund_amount?: unknown;
}

/** Usulan jumlah yang baru, selama belum disetujui */
export type ReviseReturnInput = Pick<CreateReturnOrderInput, 'items' | 'refund_amount'>;

export interface ApprovalInput {
  name?: unknown;
  /** Bank, nomor, dan nama pemilik rekening dalam satu teks */
  account?: unknown;
}

/** Jawaban customer atau supplier dari link. version = usulan yang dilihatnya, supaya tidak menyetujui yang sudah diganti */
export interface PublicAnswerInput extends ApprovalInput {
  version?: unknown;
  note?: unknown;
}

export interface ReturnOrderListQuery {
  status?: string;
  company_id?: string;
  search?: string;
  /** Khusus pilihan SO: satu SO saja, dari tombol di detailnya */
  order_id?: string;
}
