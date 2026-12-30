import { sendWhatsappFile } from '../../clients/whatsapp';
import logger from '../../config/logger';
import { ConflictError, NotFoundError } from '../../utils/app-error';
import { customerCreditUrl } from '../../utils/document-check';
import { rupiah } from '../../utils/pdf';
import { creditFileName, renderCreditNote } from './document';
import type CreditNote from './model';
import { findCreditNote, updateCreditNote } from './repository';

export const buildCreditDocument = async (note: CreditNote) => ({ name: creditFileName(note), content: await renderCreditNote(note) });

const describeResult = (note: CreditNote): string => {
  const parts = [
    ...(note.bill_amount > 0 ? [`tagihan *${note.sales_order.so_no}* berkurang ${rupiah(note.bill_amount)}`] : []),
    ...(note.balance_amount > 0 ? [`saldo ${rupiah(note.balance_amount)} tersimpan untuk pesanan Anda berikutnya`] : []),
    ...(note.transfer_amount > 0 ? [note.transferred_at ? `${rupiah(note.transfer_amount)} sudah kami transfer` : `${rupiah(note.transfer_amount)} akan kami transfer`] : []),
  ];
  return parts.join(', dan ');
};

const buildCaption = (note: CreditNote): string => {
  const hello = `Halo ${note.contact_name},`;
  const seller = `*${note.company.company_name}*`;
  const link = customerCreditUrl(note.id);
  if (note.status === 'cancelled') return `${hello} credit note *${note.note_no}* dari ${seller} dibatalkan: ${note.cancel_reason}. Tagihan Anda tidak berubah.`;
  if (note.approved_at) return `${hello} credit note *${note.note_no}* dari ${seller} sudah resmi: ${describeResult(note)}. Ini dokumennya untuk Anda simpan.`;
  return `${hello} ${seller} memberi potongan *${rupiah(note.amount)}* untuk pesanan *${note.sales_order.so_no}*: ${note.description}\n\nCek rinciannya, lalu tekan *Saya Setuju* atau *Minta Diubah* di sini: ${link}`;
};

const send = async (id: string): Promise<void> => {
  const note = (await findCreditNote({ id }))!;
  const { name, content } = await buildCreditDocument(note);
  await sendWhatsappFile(note.owner_id, {
    phone: note.customer_phone,
    content,
    name,
    type: 'application/pdf',
    caption: buildCaption(note),
    key: `credit-note-${id}-${note.status}-${note.history.length}-${Math.floor(Date.now() / 60_000)}`,
  });
  await updateCreditNote(id, { document_sent_at: new Date() });
};

/** Tidak pernah melempar error: credit note-nya sudah tersimpan, dan masih bisa dikirim ulang */
export const sendCreditDocument = async (id: string): Promise<void> => {
  if (!process.env.WHATSAPP_GATEWAY_URL) return;
  await send(id).catch((err: unknown) => {
    if (!(err instanceof NotFoundError)) logger.warn(`[credit-notes] dokumen ${id} gagal dikirim: ${err instanceof Error ? err.message : String(err)}`);
  });
};

/** Dari tombol Kirim Ulang, jadi kegagalannya ditampilkan */
export const resendCreditDocument = async (id: string): Promise<void> => {
  try {
    await send(id);
  } catch (err) {
    if (err instanceof NotFoundError) throw new ConflictError('WhatsApp usaha belum terhubung. Owner bisa menghubungkannya di Metode Pembayaran');
    throw err;
  }
};
