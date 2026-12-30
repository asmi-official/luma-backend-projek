import { sendWhatsappFile } from '../../clients/whatsapp';
import logger from '../../config/logger';
import { ConflictError, NotFoundError } from '../../utils/app-error';
import { supplierClaimUrl } from '../../utils/document-check';
import { rupiah } from '../../utils/pdf';
import { formatQuantity } from '../../utils/quantity';
import { withClaims } from '../trade-promo-usages/claim';
import { findUsages } from '../trade-promo-usages/repository';
import { writeDate } from '../trade-promos/describe';
import { remainingAmount, remainingQuantity } from './bill';
import { noteFileName, renderDebitNote } from './document';
import type DebitNote from './model';
import { describeBasis, describeClaim, subjectOf } from './subject';
import { findDebitNote, updateDebitNote } from './repository';

export const buildNoteDocument = async (note: DebitNote) => ({
  name: noteFileName(note),
  content: await renderDebitNote(note, note.promo ? await withClaims(note.promo, await findUsages({ debit_note_id: note.id })) : []),
});

const describeRemaining = (note: DebitNote): string => {
  const [amount, quantity] = [remainingAmount(note), remainingQuantity(note)];
  // sesudah sebagian dibayar uang, sisanya belum tentu pas untuk barang utuh
  return quantity !== null && quantity * note.unit_value! === amount ? `${formatQuantity(quantity)} ${note.promo!.free_product!.unit}` : rupiah(amount);
};

const lastRejection = ({ payments }: DebitNote): string | null => {
  const last = payments[payments.length - 1];
  return last?.status === 'rejected' ? last.reject_reason : null;
};

const describeOpen = (note: DebitNote): string => {
  const rejected = lastRejection(note);
  if (rejected) return `penggantian yang Anda kirim untuk debit note *${note.note_no}* belum bisa diterima: ${rejected}. Sisanya *${describeRemaining(note)}*.`;
  const isPartial = remainingAmount(note) < note.amount;
  return `debit note *${note.note_no}* ${isPartial ? 'sudah diganti sebagian' : 'sudah resmi, terima kasih'}. ${isPartial ? 'Sisanya' : 'Totalnya'} *${describeRemaining(note)}*, paling lambat ${writeDate(note.pay_by!)}.`;
};

const buildCaption = (note: DebitNote): string => {
  const { id, type, supplier_contact, company, note_no, status } = note;
  const greeting = `Halo ${supplier_contact}, `;
  const seller = `*${company.company_name}*`;
  const link = supplierClaimUrl(id);
  if (status === 'paid') return `${greeting}terima kasih. Debit note *${note_no}* untuk ${subjectOf(note).name} dari ${seller} sudah *LUNAS*. Ini dokumennya untuk Anda simpan.`;
  if (status === 'cancelled') return `${greeting}debit note *${note_no}* dari ${seller} dibatalkan: ${note.cancel_reason}. Tidak ada yang perlu diganti.`;
  if (status === 'open') {
    const methods = type === 'bonus' ? 'Ganti Barang, Transfer, atau Potong Tagihan' : 'Transfer atau Potong Tagihan';
    return `${greeting}${describeOpen(note)}\n\nPilih cara menggantinya (${methods}) dan kirim buktinya di sini: ${link}`;
  }
  return `${greeting}ini ${describeClaim(note)} dari ${seller}, *${describeRemaining(note)}*. ${describeBasis(note)}\n\nCek rinciannya, lalu tekan Saya Setuju atau Minta Diubah di sini: ${link}`;
};

const send = async (id: string): Promise<void> => {
  const note = (await findDebitNote({ id }))!;
  const { name, content } = await buildNoteDocument(note);
  await sendWhatsappFile(note.owner_id, {
    phone: note.supplier_phone,
    content,
    name,
    type: 'application/pdf',
    caption: buildCaption(note),
    key: `debit-note-${id}-${note.status}-${note.history.length}-${note.payments.length}-${Math.floor(Date.now() / 60_000)}`,
  });
  await updateDebitNote(id, { document_sent_at: new Date() });
};

/** Tidak pernah melempar error: debit note-nya sudah tersimpan, dan masih bisa dikirim ulang */
export const sendNoteDocument = async (id: string): Promise<void> => {
  if (!process.env.WHATSAPP_GATEWAY_URL) return;
  await send(id).catch((err: unknown) => {
    // usaha yang belum menghubungkan WhatsApp bukan kegagalan
    if (!(err instanceof NotFoundError)) logger.warn(`[debit-notes] dokumen ${id} gagal dikirim: ${err instanceof Error ? err.message : String(err)}`);
  });
};

/** Dari tombol Kirim Ulang, jadi kegagalannya ditampilkan */
export const resendNoteDocument = async (id: string): Promise<void> => {
  try {
    await send(id);
  } catch (err) {
    if (err instanceof NotFoundError) throw new ConflictError('WhatsApp usaha belum terhubung. Owner bisa menghubungkannya di Metode Pembayaran');
    throw err;
  }
};
