import logger from '../../config/logger';
import { sendWhatsappFile } from '../../clients/whatsapp';
import { ConflictError, NotFoundError } from '../../utils/app-error';
import { findCompanyById } from '../company/repository';
import { findSalesOrders } from '../sales-orders/repository';
import type { OrderWithItems } from './lock';
import type DeliveryOrder from './model';
import { noteFileName, renderDeliveryNote } from './note';
import { findDeliveryOrder, updateDeliveryOrder } from './repository';

const noteUrl = (id: string): string => {
  const frontendUrl = process.env.FRONTEND_URL?.trim().replace(/\/+$/, '');
  if (!frontendUrl) throw new Error('FRONTEND_URL belum diatur di server');
  return `${frontendUrl}/surat-jalan/${id}`;
};

const buildCaption = ({ id, do_no, status, courier, recipient_name, receipt_reject_reason, return_order_id }: DeliveryOrder, seller: string): string => {
  if (status === 'received') {
    return `Halo ${recipient_name}, terima kasih, barang dari *${seller}* dengan surat jalan *${do_no}* sudah tercatat diterima. Ini dokumen resminya untuk Anda simpan.\n\nBisa diunduh lagi di sini: ${noteUrl(id)}`;
  }
  if (receipt_reject_reason) {
    return `Halo ${recipient_name}, foto surat jalan *${do_no}* dari *${seller}* belum sesuai: ${receipt_reject_reason}\n\nUnggah foto baru di sini: ${noteUrl(id)}`;
  }
  const goods = return_order_id ? 'barang pengganti' : 'pesanan';
  return `Halo ${recipient_name}, ${goods} Anda dari *${seller}* dikirim lewat ${courier} dengan surat jalan *${do_no}*.\n\nSetelah barangnya sampai, cek jumlahnya, tanda tangani surat jalannya, lalu unggah fotonya di sini: ${noteUrl(id)}`;
};

/** PDF sesuai keadaan DO-nya sekarang; yang diunduh penjual, customer, dan yang dikirim ke WhatsApp selalu sama */
export const buildDeliveryNote = async (order: OrderWithItems, delivery: DeliveryOrder) => {
  const branch = await findCompanyById(delivery.company_id);
  const seller = { company_name: branch?.company_name ?? 'toko kami', address: branch?.address, phone: branch?.phone };
  return { name: noteFileName(delivery), content: await renderDeliveryNote(order, delivery, seller), seller };
};

const send = async (id: string): Promise<void> => {
  const delivery = (await findDeliveryOrder(id))!;
  const [order] = await findSalesOrders({ id: delivery.sales_order_id });
  const { name, content, seller } = await buildDeliveryNote(order as OrderWithItems, delivery);
  await sendWhatsappFile(delivery.owner_id, {
    phone: order!.contact_phone,
    content,
    name,
    type: 'application/pdf',
    caption: buildCaption(delivery, seller.company_name),
    key: `delivery-order-${id}-${delivery.status}-${Math.floor(Date.now() / 60_000)}`,
  });
  await updateDeliveryOrder(id, { note_sent_at: new Date() });
};

/** Tidak pernah melempar error: DO-nya sudah tercatat, dan link-nya masih bisa disalin atau dikirim ulang */
export const sendDeliveryNote = async (id: string): Promise<void> => {
  if (!process.env.WHATSAPP_GATEWAY_URL) return;
  await send(id).catch((err: unknown) => {
    // usaha yang belum menghubungkan WhatsApp bukan kegagalan
    if (!(err instanceof NotFoundError)) logger.warn(`[delivery-orders] surat jalan ${id} gagal dikirim: ${err instanceof Error ? err.message : String(err)}`);
  });
};

/** Dari tombol Kirim Ulang, jadi kegagalannya ditampilkan */
export const resendDeliveryNote = async (id: string): Promise<void> => {
  try {
    await send(id);
  } catch (err) {
    if (err instanceof NotFoundError) throw new ConflictError('WhatsApp usaha belum terhubung. Owner bisa menghubungkannya di Metode Pembayaran');
    throw err;
  }
};
