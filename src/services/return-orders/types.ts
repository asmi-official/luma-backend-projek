/** Dikirim multipart bersama field file `photo`, jadi items berupa teks JSON */
export interface CreateReturnOrderInput {
  delivery_order_id?: string;
  /** [{ item_id, quantity }] dengan item_id = id produk di Sales Order */
  items?: unknown;
  reason?: string;
  approved_by?: string;
  resolution?: string;
}

export interface ReturnOrderListQuery {
  status?: string;
  company_id?: string;
  search?: string;
}
