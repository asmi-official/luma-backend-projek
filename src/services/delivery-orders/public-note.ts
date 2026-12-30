import { NotFoundError, TooManyRequestsError } from '../../utils/app-error';
import { isUuid } from '../../utils/quantity';
import { hitRateLimit } from '../../utils/rate-limit';
import { findCompanyById } from '../company/repository';
import { findSalesOrders } from '../sales-orders/repository';
import { assertStatus, type OrderWithItems } from './lock';
import type DeliveryOrder from './model';
import { parsePhoto, saveCustomerReceipt } from './receipt';
import { findDeliveryOrder } from './repository';
import { buildDeliveryNote } from './whatsapp';

const UPLOADS_PER_MINUTE = 5;

const readDelivery = async (id: string): Promise<DeliveryOrder> => {
  const delivery = isUuid(id) ? await findDeliveryOrder(id) : null;
  if (!delivery) throw new NotFoundError('Surat jalan tidak ditemukan');
  return delivery;
};

/** Yang perlu diketahui penerima barang. Siapa pun yang punya link-nya bisa membukanya, jadi alamat, ongkir, dan fotonya tidak ikut */
export const getPublicDeliveryNoteService = async (id: string) => {
  const delivery = await readDelivery(id);
  const [order] = await findSalesOrders({ id: delivery.sales_order_id });
  const branch = await findCompanyById(delivery.company_id);
  const { do_no, status, created_at, received_at, courier, sender_name, driver_phone, vehicle_no, recipient_name, receipt_uploaded_at, receipt_reject_reason } = delivery;
  return {
    id: delivery.id,
    do_no,
    status,
    created_at,
    received_at,
    receipt_uploaded_at,
    receipt_reject_reason,
    courier,
    driver: { name: sender_name, phone: driver_phone, vehicle_no },
    recipient_name,
    branch: { name: branch?.company_name ?? '-' },
    so_no: order!.so_no,
    items: (order as OrderWithItems).items.flatMap(({ id: item_id, product_name, unit, pack_unit, pack_size }) => {
      const item = delivery.items.find(({ sales_order_item_id }) => sales_order_item_id === item_id);
      return item ? [{ id: item_id, product_name, unit, pack_unit, pack_size, quantity: item.quantity, received_quantity: item.received_quantity }] : [];
    }),
  };
};

/** Dokumen yang sama dengan yang dikirim ke WhatsApp customer, supaya bisa diunduh lagi kalau hilang */
export const getPublicDeliveryNoteFileService = async (id: string) => {
  const delivery = await readDelivery(id);
  assertStatus(delivery, 'shipping', 'checking', 'received');
  const [order] = await findSalesOrders({ id: delivery.sales_order_id });
  return buildDeliveryNote(order as OrderWithItems, delivery);
};

export const sendCustomerReceiptService = async (id: string, file: Express.Multer.File | undefined) => {
  const { id: delivery_id, sales_order_id } = await readDelivery(id);
  const wait = hitRateLimit(`delivery-note:${delivery_id}`, UPLOADS_PER_MINUTE);
  if (wait > 0) throw new TooManyRequestsError(`Terlalu sering mencoba. Coba lagi dalam ${wait} detik.`, wait);
  await saveCustomerReceipt(delivery_id, sales_order_id, parsePhoto(file));
  return getPublicDeliveryNoteService(delivery_id);
};
