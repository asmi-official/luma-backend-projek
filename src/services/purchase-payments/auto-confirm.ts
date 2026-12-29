import sequelize from '../../databases';
import { notifyPaymentAnswer } from '../notifications/events';
import { REMIND_BEFORE } from './deadline';
import { claimExpiredPayments, claimPaymentsToRemind, findOrdersOf } from './repository';
import { sendPaymentDocument } from './whatsapp';

const sendAll = async (ids: string[]): Promise<void> => {
  // satu per satu, supaya gateway WhatsApp tidak dibanjiri
  for (const id of ids) await sendPaymentDocument(id);
};

/** Pembayaran yang tidak dijawab sampai batasnya dianggap diterima, dan kedua pihak dikabari */
export const confirmExpiredPaymentsService = async (now = new Date()): Promise<number> => {
  const payments = await sequelize.transaction(async (t) => {
    const claimed = await claimExpiredPayments(now, t);
    const orders = new Map((await findOrdersOf([...new Set(claimed.map((row) => row.purchase_order_id))], t)).map((order) => [order.id, order]));
    for (const payment of claimed) await notifyPaymentAnswer(orders.get(payment.purchase_order_id)!, payment, null, t);
    return claimed;
  });
  await sendAll(payments.map(({ id }) => id));
  return payments.length;
};

/** Ditandai sebelum dikirim, jadi supplier paling banyak diingatkan sekali */
export const remindUnansweredPaymentsService = async (now = new Date()): Promise<number> => {
  const payments = await claimPaymentsToRemind(now, new Date(now.getTime() + REMIND_BEFORE));
  await sendAll(payments.map(({ id }) => id));
  return payments.length;
};
