import { QueryTypes } from 'sequelize';
import { sendWhatsappFile } from '../../clients/whatsapp';
import logger from '../../config/logger';
import sequelize from '../../databases';
import { NotFoundError } from '../../utils/app-error';
import { wibDate, wibDayStart, wibTime } from '../../utils/time';
import { claimUnreported } from '../bonus-shares/repository';
import { sendBonusReport } from '../bonus-shares/whatsapp';
import { notifyDebitNote, notifyTradePromo } from '../notifications/events';
import { writeDate } from '../trade-promos/describe';
import { claimWeeklyReports, findTradePromo } from '../trade-promos/repository';
import { buildPromoDocument, sendPromoDocument } from '../trade-promos/whatsapp';
import { findUserById } from '../users/repository';
import { findDebitNote } from './repository';
import { sendNoteDocument } from './whatsapp';

/** Jam WIB mulai mengingatkan, supaya tidak ada pesan tengah malam */
const START_TIME = '09:00:00';
const DAY = 24 * 60 * 60 * 1000;
const TODAY = 'CAST(:today AS date)';
const HAS_WAITING = `EXISTS (SELECT 1 FROM debit_note_payments p WHERE p.debit_note_id = r.id AND p.status = 'waiting'`;

/** Ditandai sebelum dikirim, jadi paling banyak sekali sehari walau servernya dimulai ulang */
const claim = async (table: 'trade_promos' | 'debit_notes', condition: string, today: string): Promise<string[]> => {
  const rows = await sequelize.query<{ id: string }>(`UPDATE ${table} r SET last_reminded_on = ${TODAY} WHERE r.last_reminded_on IS DISTINCT FROM ${TODAY} AND ${condition} RETURNING r.id`, { replacements: { today }, type: QueryTypes.SELECT });
  return rows.map(({ id }) => id);
};

/** 14, 7, dan 1 hari sebelum batas klaim, selama masih ada pemakaian yang belum diklaim */
const claimClosing = (today: string) =>
  claim(
    'trade_promos',
    `r.funded_by = 'supplier' AND r.status IN ('active', 'stopped') AND r.claim_until - ${TODAY} IN (14, 7, 1)
     AND EXISTS (SELECT 1 FROM trade_promo_usages u JOIN sales_orders o ON o.id = u.sales_order_id AND o.status NOT IN ('rejected', 'cancelled')
       WHERE u.trade_promo_id = r.id AND u.debit_note_id IS NULL AND (u.covered_amount > 0 OR u.covered_quantity > 0))`,
    today
  );

/** 3 hari sebelum, di harinya, sehari sesudahnya, lalu tiap 7 hari, selama supplier belum mengirim apa pun */
const claimUnpaid = (today: string) =>
  claim('debit_notes', `r.status = 'open' AND NOT ${HAS_WAITING}) AND (${TODAY} - r.pay_by IN (-3, 0) OR (${TODAY} > r.pay_by AND MOD(${TODAY} - r.pay_by - 1, 7) = 0))`, today);

/** Setiap hari sesudah dikirim; barang yang tanggal kirimnya belum tiba tidak perlu dicek dulu */
const claimUnchecked = (today: string) =>
  claim('debit_notes', `r.status = 'open' AND ${HAS_WAITING} AND p.sent_on <= ${TODAY} AND (p.created_at AT TIME ZONE 'Asia/Jakarta')::date < ${TODAY})`, today);

const remindClosing = async (id: string, today: string): Promise<void> => {
  const promo = (await findTradePromo({ id }))!;
  const message = `${promo.name} dari ${promo.supplier_name} masih punya pemakaian yang belum diklaim. Batas klaimnya ${writeDate(promo.claim_until!)}.`;
  await notifyTradePromo(promo, { type: 'TRADE_PROMO_CLAIM_DUE', title: 'Batas klaim promo mendekat', message });
  const owner = await findUserById(promo.owner_id);
  if (!owner?.phone || !process.env.WHATSAPP_GATEWAY_URL) return;
  const { name, content } = await buildPromoDocument(promo, 'report');
  await sendWhatsappFile(promo.owner_id, {
    phone: owner.phone,
    content,
    name,
    type: 'application/pdf',
    caption: `Halo ${owner.full_name}, pengingat dari Luma: ${message} Buat klaimnya di menu Debit & Credit Note.`,
    key: `trade-promo-claim-due-${id}-${today}`,
  });
};

const remindUnchecked = async (id: string): Promise<void> => {
  const note = (await findDebitNote({ id }))!;
  await notifyDebitNote(note, { type: 'DEBIT_NOTE_PAYMENT', title: 'Penggantian klaim belum dicek', message: `${note.supplier_name} sudah mengirim penggantian untuk ${note.note_no}. Cek dulu, lalu tekan Setuju atau Tidak Sesuai.` });
};

const isMonday = (today: string): boolean => new Date(`${today}T00:00:00Z`).getUTCDay() === 1;

/** Satu yang gagal tidak menghentikan pengingat lainnya */
const remindEach = async (ids: string[], remind: (id: string) => Promise<void>): Promise<void> => {
  // satu per satu, supaya gateway WhatsApp tidak dibanjiri
  for (const id of ids) {
    await remind(id).catch((err: unknown) => {
      // usaha yang belum menghubungkan WhatsApp tetap mendapat kabar di tombol lonceng
      if (!(err instanceof NotFoundError)) logger.warn(`[debit-notes] pengingat ${id} gagal: ${err instanceof Error ? err.message : String(err)}`);
    });
  }
};

export const sendClaimRemindersService = async (now = new Date()): Promise<void> => {
  if (wibTime(now) < START_TIME) return;
  const today = wibDate(now);
  await remindEach(await claimClosing(today), (id) => remindClosing(id, today));
  await remindEach(await claimUnpaid(today), sendNoteDocument);
  await remindEach(await claimUnchecked(today), remindUnchecked);
  if (!isMonday(today)) return;
  await remindEach(await claimUnreported(), (id) => sendBonusReport(id, today));
  await remindEach(await claimWeeklyReports(today, new Date(wibDayStart(today).getTime() - 7 * DAY)), (id) => sendPromoDocument(id, 'report'));
};
