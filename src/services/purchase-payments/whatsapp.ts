import { sendWhatsappFile } from '../../clients/whatsapp';
import logger from '../../config/logger';
import { ConflictError, NotFoundError } from '../../utils/app-error';
import { supplierPaymentUrl } from '../../utils/document-check';
import { rupiah } from '../../utils/pdf';
import { writeTime } from '../../utils/official-document';
import type PurchaseOrder from '../purchase-orders/model';
import { findPurchaseOrder } from '../purchase-orders/repository';
import { paymentFileName, renderPaymentDocument } from './document';
import { autoConfirmFrom, CONFIRM_DAYS } from './deadline';
import type PurchasePayment from './model';
import { findPurchasePayment, updatePurchasePayment } from './repository';
import { PAYMENT_LABEL } from './view';

const buildCaption = ({ supplier_contact, company, po_no, bank_name, bank_account_no }: PurchaseOrder, payment: PurchasePayment, deadline: Date | null): string => {
  const { id, kind, amount, received_at, is_auto_confirmed, reminded_at } = payment;
  const paid = `*${PAYMENT_LABEL[kind]} ${rupiah(amount)}*`;
  if (is_auto_confirmed) return `Halo ${supplier_contact}, uang ${paid} untuk *${po_no}* dari *${company.company_name}* tercatat sudah diterima, karena belum ada jawaban sampai batas waktunya. Kalau uangnya ternyata belum masuk, hubungi ${company.company_name}.`;
  if (received_at) return `Halo ${supplier_contact}, terima kasih. Uang ${paid} untuk *${po_no}* dari *${company.company_name}* sudah Anda pastikan diterima. Ini dokumen resminya untuk Anda simpan.`;
  const link = supplierPaymentUrl(id);
  const answer = link ? `\n\nTolong cek rekening Anda dulu, lalu tekan Uang Sudah Diterima atau Belum Diterima di sini: ${link}` : '';
  const limit = deadline ? `\n\n*PENTING:* batas menjawab ${CONFIRM_DAYS} hari, sampai *${writeTime(deadline)}*. Lewat dari itu pembayaran ini ditutup otomatis dan uangnya dianggap sudah Anda terima.` : '';
  const opening = reminded_at ? 'mengingatkan, ' : '';
  return `Halo ${supplier_contact}, ${opening}*${company.company_name}* sudah mentransfer ${paid} untuk *${po_no}* ke ${bank_name} ${bank_account_no}.${answer}${limit}`;
};

const send = async (id: string): Promise<void> => {
  const payment = (await findPurchasePayment({ id }))!;
  const order = (await findPurchaseOrder({ id: payment.purchase_order_id }))!;
  const now = new Date();
  // hitungannya hanya mulai di pengiriman pertama; kirim ulang tidak memundurkannya
  const auto_confirm_at = payment.sent_at ? payment.auto_confirm_at : autoConfirmFrom(now);
  await sendWhatsappFile(order.owner_id, {
    phone: order.supplier_phone,
    content: await renderPaymentDocument(order, payment, auto_confirm_at),
    name: paymentFileName(order, payment),
    type: 'application/pdf',
    caption: buildCaption(order, payment, auto_confirm_at),
    key: `purchase-payment-${id}-${payment.received_at ? 'diterima-' : ''}${Math.floor(Date.now() / 60_000)}`,
  });
  await updatePurchasePayment(id, { sent_at: now, auto_confirm_at });
};

/** Tidak pernah melempar error: pembayarannya sudah tercatat, dan buktinya masih bisa dikirim ulang */
export const sendPaymentDocument = async (id: string): Promise<void> => {
  if (!process.env.WHATSAPP_GATEWAY_URL) return;
  await send(id).catch((err: unknown) => {
    // usaha yang belum menghubungkan WhatsApp bukan kegagalan
    if (!(err instanceof NotFoundError)) logger.warn(`[purchase-payments] bukti ${id} gagal dikirim: ${err instanceof Error ? err.message : String(err)}`);
  });
};

/** Dari tombol Kirim Ulang, jadi kegagalannya ditampilkan */
export const resendPaymentDocument = async (id: string): Promise<void> => {
  try {
    await send(id);
  } catch (err) {
    if (err instanceof NotFoundError) throw new ConflictError('WhatsApp usaha belum terhubung. Owner bisa menghubungkannya di Metode Pembayaran');
    throw err;
  }
};
