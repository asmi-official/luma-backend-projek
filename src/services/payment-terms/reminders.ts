import { QueryTypes } from 'sequelize';
import { sendWhatsappFile } from '../../clients/whatsapp';
import logger from '../../config/logger';
import sequelize from '../../databases';
import { NotFoundError } from '../../utils/app-error';
import { rupiah, writeDay } from '../../utils/pdf';
import { wibDate, wibDayStart, wibTime } from '../../utils/time';
import { OPEN_BILL, REMAINING } from '../customer-credits/bill-sql';
import { notifyPayableDue } from '../notifications/events';
import { remainingBill } from '../purchase-orders/bill';
import { PAYABLE, REMAINING_PAYABLE } from '../purchase-orders/bill-sql';
import type PurchaseOrder from '../purchase-orders/model';
import { noteFileName, renderPurchaseOrder } from '../purchase-orders/note';
import { findPurchaseOrder } from '../purchase-orders/repository';
import { sendOrderInvoice } from '../sales-orders/delivery';
import { findUserById } from '../users/repository';
import { daysPast } from './terms';

/** Jam WIB mulai mengingatkan, supaya tidak ada pesan tengah malam */
const START_TIME = '09:00:00';
const BEFORE_DAYS = 3;
const REPEAT_DAYS = 7;

const DAYS_PAST = `(CAST(:today AS date) - o.due_date)`;
const NOT_YET_TODAY = `o.last_reminded_on IS DISTINCT FROM CAST(:today AS date)`;

/** Ditandai sebelum dikirim, jadi satu tagihan paling banyak sekali sehari walau servernya dimulai ulang */
const claim = async (table: string, condition: string, today: string): Promise<string[]> => {
  const rows = await sequelize.query<{ id: string }>(`UPDATE ${table} o SET last_reminded_on = CAST(:today AS date) WHERE o.due_date IS NOT NULL AND ${NOT_YET_TODAY} AND ${condition} RETURNING o.id`, {
    replacements: { today, before: -BEFORE_DAYS, repeat: REPEAT_DAYS },
    type: QueryTypes.SELECT,
  });
  return rows.map(({ id }) => id);
};

/** 3 hari sebelum, di harinya, sehari sesudahnya, lalu tiap 7 hari. Berhenti selama bukti transfernya belum dicek penjual */
const claimReceivables = (today: string) =>
  claim(
    'sales_orders',
    `${OPEN_BILL} AND o.status = 'sent' AND NOT o.is_test AND ${REMAINING} > 0
     AND (o.transfer_proof_url IS NULL OR o.transfer_reject_reason IS NOT NULL)
     AND (${DAYS_PAST} IN (:before, 0) OR (${DAYS_PAST} > 0 AND MOD(${DAYS_PAST} - 1, :repeat) = 0))`,
    today
  );

const claimPayables = (today: string) => claim('purchase_orders', `${PAYABLE} AND ${REMAINING_PAYABLE} > 0 AND ${DAYS_PAST} IN (:before, 0)`, today);

const remindOwner = async (order: PurchaseOrder, message: string, today: string): Promise<void> => {
  const owner = await findUserById(order.owner_id);
  if (!owner?.phone || !process.env.WHATSAPP_GATEWAY_URL) return;
  await sendWhatsappFile(order.owner_id, {
    phone: owner.phone,
    content: await renderPurchaseOrder(order),
    name: noteFileName(order),
    type: 'application/pdf',
    caption: `Halo ${owner.full_name}, pengingat dari Luma: ${message} Sesudah ditransfer, catat pembayarannya di menu Hutang Piutang.`,
    key: `payable-due-${order.id}-${today}`,
  });
};

const remindPayable = async (id: string, today: string): Promise<void> => {
  const order = (await findPurchaseOrder({ id }))!;
  const when = daysPast(order.due_date!, today) === 0 ? 'hari ini' : writeDay(wibDayStart(order.due_date!));
  const message = `Hutang ${rupiah(remainingBill(order))} ke ${order.supplier_name} untuk ${order.po_no} jatuh tempo ${when}.`;
  await notifyPayableDue(order, message);
  await remindOwner(order, message, today).catch((err: unknown) => {
    // usaha yang belum menghubungkan WhatsApp tetap mendapat kabar di tombol lonceng
    if (!(err instanceof NotFoundError)) logger.warn(`[payment-terms] pengingat ${order.po_no} gagal dikirim: ${err instanceof Error ? err.message : String(err)}`);
  });
};

/** Mengingatkan customer yang berhutang dan Owner yang harus membayar supplier */
export const sendPaymentRemindersService = async (now = new Date()): Promise<{ receivables: number; payables: number }> => {
  if (wibTime(now) < START_TIME) return { receivables: 0, payables: 0 };
  const today = wibDate(now);
  const [receivables, payables] = [await claimReceivables(today), await claimPayables(today)];
  // satu per satu, supaya gateway WhatsApp tidak dibanjiri
  for (const id of receivables) await sendOrderInvoice(id);
  for (const id of payables) await remindPayable(id, today);
  return { receivables: receivables.length, payables: payables.length };
};
