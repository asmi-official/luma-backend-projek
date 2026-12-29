import type { Transaction } from 'sequelize';
import sequelize from '../../databases';
import { ConflictError } from '../../utils/app-error';
import { parseEvidence } from '../../utils/file-signature';
import type { JwtPayload } from '../../utils/jwt';
import { uploadDocumentService } from '../documents/service';
import { notifyDeliveryReceipt } from '../notifications/events';
import { createPurchaseService } from '../purchases/service';
import { finishReplacedReturn } from '../return-orders/replacement';
import { sumUnfulfilled } from '../return-orders/repository';
import { isOpenBill } from '../sales-orders/bill';
import { sendOrderInvoice } from '../sales-orders/delivery';
import { lockSalesOrder } from '../sales-orders/repository';
import { getSalesOrderService } from '../sales-orders/service';
import { finishOrder, isOrderComplete } from '../sales-orders/settlement';
import { parseReason } from '../sales-orders/validation';
import { parseHandover, saveHandovers } from './handover';
import { assertStatus, lockOwnOrder, pickDelivery, signerName, type LockedOrder } from './lock';
import type DeliveryOrder from './model';
import { findDeliveryOrder, findDeliveryOrders, sumQuantities, updateDeliveryOrder } from './repository';
import { restockReturned } from './stock';
import type { DeliveryOutcomeInput } from './types';
import { sendDeliveryNote } from './whatsapp';

export const parsePhoto = (file: Express.Multer.File | undefined) => parseEvidence(file, 'photo', 'Foto surat jalan', 'surat-jalan');

const today = (): string => new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeZone: 'Asia/Jakarta' }).format(new Date());

/** Ongkir yang ditanggung penjual. Dicatat saat DO selesai, karena sebelumnya DO masih bisa dibatalkan */
const recordShippingCost = async ({ id: delivery_order_id, courier, do_no, shipping_paid_by, shipping_cost, company_id }: DeliveryOrder, requester: JwtPayload, t: Transaction) => {
  if (shipping_paid_by !== 'company' || !shipping_cost) return;
  await createPurchaseService(
    {
      purchase_date: today(),
      company_id,
      supplier_name: courier,
      note: `Ongkir ${do_no}`,
      status: 'Selesai',
      items: [{ item_name: `Ongkir ${do_no}`, quantity: 1, unit: 'kali', unit_price: shipping_cost }],
    },
    requester,
    t,
    { delivery_order_id }
  );
};

type Receipt = { delivery: DeliveryOrder; receipt_url: string; input: DeliveryOutcomeInput | undefined };

/** Menyelesaikan DO, dan return-nya untuk DO pengganti, atau SO-nya kalau semua barangnya sudah diterima */
const finishDelivery = async ({ order, status }: LockedOrder, { delivery, receipt_url, input }: Receipt, requester: JwtPayload, t: Transaction) => {
  const { handovers, shortage_reason } = parseHandover(input, delivery);
  const received_at = new Date();
  const received_by = await signerName(requester, t);
  await updateDeliveryOrder(delivery.id, { status: 'received', receipt_url, received_at, received_by, receipt_reject_reason: null, shortage_reason, updated_by: requester.email }, t);
  await saveHandovers(delivery, handovers, t);
  await restockReturned(order, delivery, handovers, requester.email, t);
  if (!order.is_test) await recordShippingCost(delivery, requester, t);
  if (delivery.return_order_id) {
    await finishReplacedReturn(delivery.return_order_id, { finished_at: received_at, finished_by: received_by, updated_by: requester.email }, t);
    return;
  }

  const received = sumQuantities(await findDeliveryOrders(order.id, t), (row) => row.status === 'received');
  const isComplete = isOrderComplete(order.items, received, await sumUnfulfilled([order.id], t, { finished: true }));
  // yang diterima kurang masih harus dikirim; SO yang uangnya sudah dikembalikan tetap batal
  if (isComplete && status === 'paid') await finishOrder(order, received_at, requester.email, t);
};

/** Dokumen DITERIMA, lalu tagihannya kalau semua barang sudah sampai dan sisanya baru punya tanggal jatuh tempo */
const sendReceived = async (id: string, order_id: string, requester: JwtPayload) => {
  await sendDeliveryNote(id);
  const order = await getSalesOrderService(order_id, requester);
  if (order.status === 'sent' && isOpenBill(order)) await sendOrderInvoice(order_id);
  return order;
};

/** Foto dari tim sendiri, atau yang dikirim customer lewat chat; pengunggahnya sudah melihatnya, jadi langsung selesai */
export const receiveDeliveryOrderService = async (order_id: string, id: string, input: DeliveryOutcomeInput | undefined, file: Express.Multer.File | undefined, requester: JwtPayload) => {
  const photo = parsePhoto(file);
  await sequelize.transaction(async (t) => {
    const locked = await lockOwnOrder(order_id, requester, t);
    const delivery = pickDelivery(locked.deliveries, id);
    assertStatus(delivery, 'shipping', 'checking');
    const author = { created_by: requester.email, updated_by: requester.email };
    const { file_url } = await uploadDocumentService(photo, { ...author, user_id: requester.user_id, ref_id: delivery.id, ref_type: 'FILE_DELIVERY_ORDER' }, t);
    await finishDelivery(locked, { delivery, receipt_url: file_url, input }, requester, t);
  });
  return sendReceived(id, order_id, requester);
};

export const acceptReceiptService = async (order_id: string, id: string, input: DeliveryOutcomeInput | undefined, requester: JwtPayload) => {
  await sequelize.transaction(async (t) => {
    const locked = await lockOwnOrder(order_id, requester, t);
    const delivery = pickDelivery(locked.deliveries, id);
    assertStatus(delivery, 'checking');
    await finishDelivery(locked, { delivery, receipt_url: delivery.receipt_url!, input }, requester, t);
  });
  return sendReceived(id, order_id, requester);
};

/** Customer dikabari lewat WhatsApp beserta alasannya, dan bisa mengunggah foto baru */
export const rejectReceiptService = async (order_id: string, id: string, input: { reason?: unknown } | undefined, requester: JwtPayload) => {
  const receipt_reject_reason = parseReason(input?.reason);
  await sequelize.transaction(async (t) => {
    const delivery = pickDelivery((await lockOwnOrder(order_id, requester, t)).deliveries, id);
    assertStatus(delivery, 'checking');
    await updateDeliveryOrder(delivery.id, { status: 'shipping', receipt_url: null, receipt_uploaded_at: null, receipt_reject_reason, updated_by: requester.email }, t);
  });
  await sendDeliveryNote(id);
  return getSalesOrderService(order_id, requester);
};

/** Foto dari customer lewat link; DO baru selesai sesudah penjual mencocokkannya */
export const saveCustomerReceipt = (id: string, sales_order_id: string, photo: Express.Multer.File): Promise<void> =>
  sequelize.transaction(async (t) => {
    const order = (await lockSalesOrder(sales_order_id, t))!;
    const delivery = (await findDeliveryOrder(id, t))!;
    if (!delivery.courier) throw new ConflictError('Foto surat jalan untuk DO ini diunggah oleh penjual');
    assertStatus(delivery, 'shipping');

    const author = { created_by: 'pelanggan', updated_by: 'pelanggan' };
    const { file_url } = await uploadDocumentService(photo, { ...author, user_id: order.owner_id, ref_id: id, ref_type: 'FILE_DELIVERY_ORDER' }, t);
    await updateDeliveryOrder(id, { status: 'checking', receipt_url: file_url, receipt_uploaded_at: new Date(), receipt_reject_reason: null, updated_by: author.updated_by }, t);
    await notifyDeliveryReceipt(order, delivery.do_no, t);
  });
