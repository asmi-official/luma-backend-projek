import type DeliveryOrder from './model';

/** Pengiriman seperti yang dilihat customer: tanpa DO yang batal, nama, alamat, dan foto tanda tangannya */
export const toCustomerDeliveries = (deliveries: DeliveryOrder[]) =>
  deliveries
    .filter(({ status }) => status !== 'cancelled')
    .map(({ id, do_no, status, courier, return_order_id, created_at, received_at, items }) => ({
      id,
      do_no,
      status,
      // hanya yang lewat jasa angkut yang fotonya diunggah customer
      by_courier: courier !== null,
      is_replacement: return_order_id !== null,
      created_at,
      received_at,
      items: items.map(({ sales_order_item_id, quantity, received_quantity }) => ({ sales_order_item_id, quantity, received_quantity })),
    }));
