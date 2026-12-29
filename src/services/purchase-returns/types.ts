/** Dikirim multipart bersama field file `photo`, jadi items berupa teks JSON */
export interface CreatePurchaseReturnInput {
  purchase_order_id?: string;
  /** [{ item_id, quantity }] dengan item_id = id barang di PO */
  items?: unknown;
  reason?: unknown;
  resolution?: unknown;
  /** Uang yang diminta kembali; kosong = seharga barangnya */
  refund_amount?: unknown;
}
