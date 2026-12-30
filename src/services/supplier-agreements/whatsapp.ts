import { sendWhatsappFile } from '../../clients/whatsapp';
import logger from '../../config/logger';
import { ConflictError, NotFoundError } from '../../utils/app-error';
import { supplierAgreementUrl } from '../../utils/document-check';
import { writeDate } from '../trade-promos/describe';
import { describeAgreement } from './describe';
import { agreementFileName, KIND_LABEL, renderAgreement } from './document';
import type SupplierAgreement from './model';
import { findAgreement, updateAgreement } from './repository';

export const buildAgreementDocument = async (agreement: SupplierAgreement) => ({ name: agreementFileName(agreement), content: await renderAgreement(agreement) });

const buildCaption = (agreement: SupplierAgreement): string => {
  const { id, kind, supplier_contact, company, agreement_no, status, starts_on, ends_on, stop_reason } = agreement;
  const label = KIND_LABEL[kind].toLowerCase();
  const seller = `*${company.company_name}*`;
  if (status === 'stopped') return `Halo ${supplier_contact}, ${label} *${agreement_no}* dengan ${seller} dihentikan: ${stop_reason}. Yang sebelum hari ini tetap memakainya.`;
  if (status === 'active') return `Halo ${supplier_contact}, terima kasih. ${KIND_LABEL[kind]} *${agreement_no}* dengan ${seller} sudah resmi, berlaku ${writeDate(starts_on)} sampai ${writeDate(ends_on)}. Ini dokumennya untuk Anda simpan.`;
  return `Halo ${supplier_contact}, ${seller} mengajukan ${label}: ${describeAgreement(agreement)}. Berlaku ${writeDate(starts_on)} sampai ${writeDate(ends_on)}.\n\nCek isinya, lalu tekan Saya Setuju atau Minta Diubah di sini: ${supplierAgreementUrl(id)}`;
};

const send = async (id: string): Promise<void> => {
  const agreement = (await findAgreement({ id }))!;
  const { name, content } = await buildAgreementDocument(agreement);
  await sendWhatsappFile(agreement.owner_id, {
    phone: agreement.supplier_phone,
    content,
    name,
    type: 'application/pdf',
    caption: buildCaption(agreement),
    key: `supplier-agreement-${id}-${agreement.status}-${agreement.history.length}-${Math.floor(Date.now() / 60_000)}`,
  });
  await updateAgreement(id, { document_sent_at: new Date() });
};

/** Tidak pernah melempar error: kesepakatannya sudah tersimpan, dan dokumennya masih bisa dikirim ulang */
export const sendAgreementDocument = async (id: string): Promise<void> => {
  if (!process.env.WHATSAPP_GATEWAY_URL) return;
  await send(id).catch((err: unknown) => {
    // usaha yang belum menghubungkan WhatsApp bukan kegagalan
    if (!(err instanceof NotFoundError)) logger.warn(`[supplier-agreements] dokumen ${id} gagal dikirim: ${err instanceof Error ? err.message : String(err)}`);
  });
};

/** Dari tombol Kirim Ulang, jadi kegagalannya ditampilkan */
export const resendAgreementDocument = async (id: string): Promise<void> => {
  try {
    await send(id);
  } catch (err) {
    if (err instanceof NotFoundError) throw new ConflictError('WhatsApp usaha belum terhubung. Owner bisa menghubungkannya di Metode Pembayaran');
    throw err;
  }
};
