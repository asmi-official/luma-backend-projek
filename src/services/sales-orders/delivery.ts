import logger from '../../config/logger';
import { sendWhatsappFile } from '../../clients/whatsapp';
import { ConflictError, NotFoundError } from '../../utils/app-error';
import { rupiah, writeDay } from '../../utils/pdf';
import { wibDate, wibDayStart } from '../../utils/time';
import { findCompanyById } from '../company/repository';
import type FlexParam from '../flex-params/model';
import { daysPast, depositOf, describeTerms, finalNote } from '../payment-terms/terms';
import type SalesOrderItem from '../sales-order-items/model';
import { findOrderPayment } from '../transactions/repository';
import { findBilledCredits } from '../credit-notes/billed';
import { renderSalesOrderInvoice } from './invoice';
import type SalesOrder from './model';
import { needsApproval, summarizeBill, termsKey, transferredAmount } from './bill';
import { findSalesOrders, updateSalesOrder } from './repository';

const MAX_ERROR = 255;

const payUrl = (id: string): string => {
  const frontendUrl = process.env.FRONTEND_URL?.trim().replace(/\/+$/, '');
  if (!frontendUrl) throw new Error('FRONTEND_URL belum diatur di server');
  return `${frontendUrl}/tagihan/${id}`;
};

/** Kelebihan transfer yang akan atau sudah dikembalikan */
const refundLine = ({ refund_due, refunded_at }: SalesOrder): string => {
  if (!refund_due) return '';
  return refunded_at ? ` Kelebihan transfer ${rupiah(refund_due)} sudah kami kembalikan.` : ` Ada kelebihan transfer ${rupiah(refund_due)} yang akan kami kembalikan.`;
};

/** Yang masih harus dibayar sesudah pesanannya berjalan */
const describeDebt = ({ status, due_date, ...order }: SalesOrder, remaining: number): string => {
  const money = `*${rupiah(remaining)}*`;
  if (status !== 'sent' || !due_date) return `Sisa tagihannya ${money}, ${finalNote(order).toLowerCase()}.`;
  const past = daysPast(due_date);
  const day = writeDay(wibDayStart(due_date));
  if (past > 0) return `Tagihannya ${money} sudah lewat jatuh tempo ${past} hari, dari ${day}. Mohon segera dibayar ya.`;
  if (past === 0) return `Tagihannya ${money} jatuh tempo *hari ini*.`;
  return `Tagihannya ${money} jatuh tempo ${day}, ${-past} hari lagi.`;
};

/** Yang perlu dilakukan customer, menurut keadaan SO-nya */
const buildCaption = (order: SalesOrder, seller: string, url: string): string => {
  const { contact_name, so_no, paid_at, transfer_reject_reason, status } = order;
  const hello = `Halo ${contact_name},`;
  const which = `*${so_no}* di *${seller}*`;
  if (paid_at) return `${hello} pembayaran ${which} sudah kami terima.${refundLine(order)} Ini invoice lunasnya.\n\nStatus pesanan: ${url}`;
  if (transfer_reject_reason) return `${hello} bukti transfer untuk ${which} belum sesuai: ${transfer_reject_reason}\n\nKirim bukti baru atau pilih cara bayar lain di sini: ${url}`;
  if (needsApproval(order)) return `${hello} ini invoice pesanan ${which}.\n\nCara bayar: *${describeTerms(order)}*.\n\nTolong dicek, lalu tekan *Saya Setuju* atau *Minta Diubah* di sini: ${url}`;

  const { transferred, due_now, remaining } = summarizeBill(order);
  if (status === 'paid' || status === 'sent') {
    const opening = status === 'sent' ? `semua barang ${which} sudah diterima.` : `pesanan ${which} sedang kami kerjakan.`;
    return `${hello} ${opening}${transferred > 0 ? ` Pembayaran yang sudah masuk ${rupiah(transferred)}.` : ''} ${describeDebt(order, remaining)}\n\nBayar di sini: ${url}`;
  }
  const due = depositOf(order) > 0 ? 'DP' : 'Tagihannya';
  if (transferred > 0) return `${hello} transfer ${rupiah(transferred)} untuk ${which} sudah kami terima. ${due} masih kurang *${rupiah(due_now)}*.\n\nKirim sisanya dan bukti transfernya di sini: ${url}`;
  if (depositOf(order) > 0) return `${hello} terima kasih sudah menyetujui ${which}. Pesanannya kami kerjakan sesudah DP *${rupiah(due_now)}* masuk.\n\nBayar DP di sini: ${url}`;
  return `${hello} ini invoice pesanan ${which}.\n\nBayar di sini: ${url}`;
};

/** PDF sesuai keadaan SO-nya sekarang; yang diunduh penjual, customer, dan yang dikirim ke WhatsApp selalu sama */
export const buildInvoice = async (order: SalesOrder & { items: SalesOrderItem[] }) => {
  const branch = await findCompanyById(order.company_id);
  const seller = { company_name: branch?.company_name ?? 'toko kami', address: branch?.address, phone: branch?.phone };
  const payment = order.paid_at ? await findOrderPayment(order.id, ['paid']) : null;
  const method = (payment as unknown as { payment_method: FlexParam | null } | null)?.payment_method?.value_param;
  const content = await renderSalesOrderInvoice(order, seller, payment && method ? { method, is_test: payment.is_test } : null, payUrl(order.id), await findBilledCredits(order.id));
  return { name: `Invoice-${order.so_no.replace(/\//g, '-')}${order.paid_at ? '-LUNAS' : ''}.pdf`, content, seller };
};

const send = async (order: SalesOrder & { items: SalesOrderItem[] }): Promise<void> => {
  const { name, content, seller } = await buildInvoice(order);
  // yang otomatis dikirim sekali per keadaan; kirim ulang boleh lagi semenit kemudian
  const state = [order.status, transferredAmount(order), order.refunded_at ? 'refunded' : '', termsKey(order), order.approved_at ? 'setuju' : '', order.due_date ?? '', wibDate(new Date())].join('-');
  const key = `sales-order-${order.id}-${state}-${Math.floor(Date.now() / 60_000)}`;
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
    const sent_at = new Date();
    // tagihan yang baru dikirim tidak diingatkan lagi di hari yang sama
    await updateSalesOrder(id, { invoice_sent_at: sent_at, invoice_error: null, ...(order!.due_date && (order!.last_reminded_on ?? '') < wibDate(sent_at) && { last_reminded_on: wibDate(sent_at) }) });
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
