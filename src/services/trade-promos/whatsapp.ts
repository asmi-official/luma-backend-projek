import { sendWhatsappFile } from '../../clients/whatsapp';
import logger from '../../config/logger';
import { ConflictError, NotFoundError } from '../../utils/app-error';
import { supplierPromoUrl } from '../../utils/document-check';
import { withClaims } from '../trade-promo-usages/claim';
import { findUsages } from '../trade-promo-usages/repository';
import { describeBenefit, writeDate } from './describe';
import { promoFileName, renderPromoLetter, renderPromoReport } from './document';
import type TradePromo from './model';
import { findTradePromo, updateTradePromo } from './repository';

type DocumentType = 'letter' | 'report';

export const buildPromoDocument = async (promo: TradePromo, kind: DocumentType) => ({
  name: promoFileName(promo, kind),
  content: kind === 'letter' ? await renderPromoLetter(promo) : await renderPromoReport(promo, await withClaims(promo, await findUsages({ trade_promo_id: promo.id }))),
});

const buildCaption = (promo: TradePromo, kind: DocumentType): string => {
  const { id, supplier_contact, company, name, promo_no, status, starts_on, ends_on, stop_reason } = promo;
  const link = supplierPromoUrl(id);
  const seller = `*${company.company_name}*`;
  if (kind === 'report') return `Halo ${supplier_contact}, ini laporan pemakaian promo *${name}* dari ${seller}.${link ? ` Laporan terbarunya selalu bisa dibuka di sini: ${link}` : ''}`;
  if (status === 'stopped') return `Halo ${supplier_contact}, promo *${name}* (${promo_no}) dari ${seller} dihentikan: ${stop_reason}. Pesanan yang sudah memakainya tetap dilaporkan dan bisa diklaim.`;
  if (status === 'active') return `Halo ${supplier_contact}, terima kasih. Promo *${name}* (${promo_no}) sudah resmi dan berlaku ${writeDate(starts_on)} sampai ${writeDate(ends_on)}. Laporan pemakaiannya bisa dilihat kapan saja di sini: ${link}`;
  return `Halo ${supplier_contact}, ${seller} mengajukan promo *${name}*: ${describeBenefit(promo)}, ${writeDate(starts_on)} sampai ${writeDate(ends_on)}.\n\nCek isinya, lalu tekan Saya Setuju atau Minta Diubah di sini: ${link}`;
};

const send = async (id: string, kind: DocumentType): Promise<void> => {
  const promo = (await findTradePromo({ id }))!;
  const { name, content } = await buildPromoDocument(promo, kind);
  await sendWhatsappFile(promo.owner_id, {
    phone: promo.supplier_phone!,
    content,
    name,
    type: 'application/pdf',
    caption: buildCaption(promo, kind),
    key: `trade-promo-${id}-${kind}-${promo.status}-${promo.history.length}-${Math.floor(Date.now() / 60_000)}`,
  });
  if (kind === 'letter') await updateTradePromo(id, { document_sent_at: new Date() });
};

/** Tidak pernah melempar error: promonya sudah tersimpan, dan dokumennya masih bisa dikirim ulang */
export const sendPromoDocument = async (id: string, kind: DocumentType = 'letter'): Promise<void> => {
  if (!process.env.WHATSAPP_GATEWAY_URL) return;
  await send(id, kind).catch((err: unknown) => {
    // usaha yang belum menghubungkan WhatsApp bukan kegagalan
    if (!(err instanceof NotFoundError)) logger.warn(`[trade-promos] dokumen ${id} gagal dikirim: ${err instanceof Error ? err.message : String(err)}`);
  });
};

/** Dari tombol Kirim Ulang, jadi kegagalannya ditampilkan */
export const resendPromoDocument = async (id: string): Promise<void> => {
  try {
    await send(id, 'letter');
  } catch (err) {
    if (err instanceof NotFoundError) throw new ConflictError('WhatsApp usaha belum terhubung. Owner bisa menghubungkannya di Metode Pembayaran');
    throw err;
  }
};
