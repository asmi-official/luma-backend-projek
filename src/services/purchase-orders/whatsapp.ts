import logger from '../../config/logger';
import { sendWhatsappFile } from '../../clients/whatsapp';
import { ConflictError, NotFoundError } from '../../utils/app-error';
import { writeDay } from '../../utils/pdf';
import { noteFileName, renderPurchaseOrder } from './note';
import { findPurchaseOrder, updatePurchaseOrder } from './repository';

const send = async (id: string): Promise<void> => {
  const order = (await findPurchaseOrder({ id }))!;
  const { po_no, supplier_contact, supplier_phone, needed_date, company } = order;
  await sendWhatsappFile(order.owner_id, {
    phone: supplier_phone,
    content: await renderPurchaseOrder(order),
    name: noteFileName(order),
    type: 'application/pdf',
    caption: `Halo ${supplier_contact}, ini Purchase Order *${po_no}* dari *${company.company_name}*. Barangnya dibutuhkan ${writeDay(new Date(needed_date))}.\n\nMohon cantumkan nomor PO ini di surat jalan.`,
    key: `purchase-order-${id}-${Math.floor(Date.now() / 60_000)}`,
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
