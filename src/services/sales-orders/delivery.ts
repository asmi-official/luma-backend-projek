import logger from '../../config/logger';
import { sendWhatsappFile } from '../../clients/whatsapp';
import { ConflictError, NotFoundError } from '../../utils/app-error';
import { findCompanyById } from '../company/repository';
import type FlexParam from '../flex-params/model';
import type SalesOrderItem from '../sales-order-items/model';
import { findOrderPayment } from '../transactions/repository';
import { renderSalesOrderInvoice } from './invoice';
import type SalesOrder from './model';
import { findSalesOrders, updateSalesOrder } from './repository';

const MAX_ERROR = 255;

const payUrl = (id: string): string => {
  const frontendUrl = process.env.FRONTEND_URL?.trim().replace(/\/+$/, '');
  if (!frontendUrl) throw new Error('FRONTEND_URL belum diatur di server');
  return `${frontendUrl}/tagihan/${id}`;
};

const buildCaption = (order: SalesOrder, seller: string, url: string): string => {
  const { contact_name, so_no, paid_at, transfer_reject_reason } = order;
  if (paid_at) return `Halo ${contact_name}, pembayaran *${so_no}* di *${seller}* sudah kami terima. Ini invoice lunasnya.\n\nStatus pesanan: ${url}`;
  if (transfer_reject_reason) {
    return `Halo ${contact_name}, bukti transfer untuk *${so_no}* di *${seller}* belum sesuai: ${transfer_reject_reason}\n\nKirim bukti baru atau pilih cara bayar lain di sini: ${url}`;
  }
  return `Halo ${contact_name}, ini invoice pesanan *${so_no}* di *${seller}*.\n\nBayar di sini: ${url}`;
};

/** PDF sesuai keadaan SO-nya sekarang; yang diunduh penjual, customer, dan yang dikirim ke WhatsApp selalu sama */
export const buildInvoice = async (order: SalesOrder & { items: SalesOrderItem[] }) => {
  const branch = await findCompanyById(order.company_id);
  const seller = { company_name: branch?.company_name ?? 'toko kami', address: branch?.address, phone: branch?.phone };
  const payment = order.paid_at ? await findOrderPayment(order.id, ['paid']) : null;
  const method = (payment as unknown as { payment_method: FlexParam | null } | null)?.payment_method?.value_param;
  const content = await renderSalesOrderInvoice(order, seller, payment && method ? { method, is_test: payment.is_test } : null, payUrl(order.id));
  return { name: `Invoice-${order.so_no.replace(/\//g, '-')}${order.paid_at ? '-LUNAS' : ''}.pdf`, content, seller };
};

const send = async (order: SalesOrder & { items: SalesOrderItem[] }): Promise<void> => {
  const { name, content, seller } = await buildInvoice(order);
  // yang otomatis dikirim sekali per keadaan; kirim ulang boleh lagi semenit kemudian
  const key = `sales-order-${order.id}-${order.status}-${Math.floor(Date.now() / 60_000)}`;
  await sendWhatsappFile(order.owner_id, {
    phone: order.contact_phone,
    content,
    name,
    type: 'application/pdf',
    caption: buildCaption(order, seller.company_name, payUrl(order.id)),
    key,
  });
};

const deliver = async (id: string): Promise<void> => {
  const [order] = await findSalesOrders({ id });
  try {
    await send(order as SalesOrder & { items: SalesOrderItem[] });
    await updateSalesOrder(id, { invoice_sent_at: new Date(), invoice_error: null });
  } catch (err) {
    // usaha yang belum menghubungkan WhatsApp bukan kegagalan; link bayarnya masih bisa disalin
    if (!(err instanceof NotFoundError)) {
      const reason = err instanceof Error ? err.message : String(err);
      logger.warn(`[sales-orders] invoice ${order?.so_no} gagal dikirim: ${reason}`);
      await updateSalesOrder(id, { invoice_error: reason.slice(0, MAX_ERROR) });
    }
    throw err;
  }
};

/**
 * Invoice PDF ke WhatsApp customer sesuai keadaan SO-nya: tagihan dengan link bayar, atau bukti lunas. Tidak pernah
 * melempar error, karena SO dan pembayarannya sudah tercatat dan invoice-nya masih bisa dikirim ulang.
 */
export const sendOrderInvoice = async (id: string): Promise<void> => {
  // server tanpa layanan WhatsApp tetap bisa memakai Sales Order
  if (!process.env.WHATSAPP_GATEWAY_URL) return;
  await deliver(id).catch(() => undefined);
};

/** Dari tombol Kirim Ulang, jadi kegagalannya ditampilkan */
export const resendOrderInvoice = async (id: string): Promise<void> => {
  try {
    await deliver(id);
  } catch (err) {
    if (err instanceof NotFoundError) throw new ConflictError('WhatsApp usaha belum terhubung. Owner bisa menghubungkannya di Metode Pembayaran');
    throw err;
  }
};
