import logger from '../../config/logger';
import { sendWhatsappFile } from '../../clients/whatsapp';
import { ConflictError, NotFoundError } from '../../utils/app-error';
import { supplierOrderUrl } from '../../utils/document-check';
import { writeDay } from '../../utils/pdf';
import { describeTerms } from '../payment-terms/terms';
import type PurchaseOrder from './model';
import { noteFileName, renderPurchaseOrder } from './note';
import { findPurchaseOrder, updatePurchaseOrder } from './repository';

const buildCaption = (order: PurchaseOrder): string => {
  const { id, po_no, supplier_contact, needed_date, approved_at, company } = order;
  const link = supplierOrderUrl(id);
  if (approved_at) {
    return `Halo ${supplier_contact}, terima kasih, Purchase Order *${po_no}* dari *${company.company_name}* sudah Anda setujui. Ini dokumen resminya untuk Anda simpan.\n\nMohon cantumkan nomor PO ini di surat jalan.${link ? `\n\nBisa diunduh lagi di sini: ${link}` : ''}`;
  }
  const terms = order.payment_term === 'full' ? '' : `\n\nCara bayar: *${describeTerms(order)}*.`;
  const answer = link ? `Cek barang, jumlah, dan harganya, lalu tekan Saya Setuju atau Minta Diubah di sini: ${link}` : 'Mohon cantumkan nomor PO ini di surat jalan.';
  return `Halo ${supplier_contact}, ini Purchase Order *${po_no}* dari *${company.company_name}*. Barangnya dibutuhkan ${writeDay(new Date(needed_date))}.${terms}\n\n${answer}`;
};

const send = async (id: string): Promise<void> => {
  const order = (await findPurchaseOrder({ id }))!;
  await sendWhatsappFile(order.owner_id, {
    phone: order.supplier_phone,
    content: await renderPurchaseOrder(order),
    name: noteFileName(order),
    type: 'application/pdf',
    caption: buildCaption(order),
    key: `purchase-order-${id}-${order.approved_at ? 'resmi-' : ''}${Math.floor(Date.now() / 60_000)}`,
  });
  await updatePurchaseOrder(id, { sent_at: new Date() });
};

/** Tidak pernah melempar error: PO-nya sudah terbit, dan PDF-nya masih bisa diunduh atau dikirim ulang */
export const sendPurchaseOrder = async (id: string): Promise<void> => {
  if (!process.env.WHATSAPP_GATEWAY_URL) return;
  await send(id).catch((err: unknown) => {
    // usaha yang belum menghubungkan WhatsApp bukan kegagalan
    if (!(err instanceof NotFoundError)) logger.warn(`[purchase-orders] PO ${id} gagal dikirim: ${err instanceof Error ? err.message : String(err)}`);
  });
};

/** Dari tombol Kirim Ulang, jadi kegagalannya ditampilkan */
export const resendPurchaseOrder = async (id: string): Promise<void> => {
  try {
    await send(id);
  } catch (err) {
    if (err instanceof NotFoundError) throw new ConflictError('WhatsApp usaha belum terhubung. Owner bisa menghubungkannya di Metode Pembayaran');
    throw err;
  }
};
