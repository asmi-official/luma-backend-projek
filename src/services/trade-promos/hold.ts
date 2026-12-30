import sequelize from '../../databases';
import type { Transaction } from 'sequelize';
import { ConflictError } from '../../utils/app-error';
import { isTransferToCheck } from '../sales-orders/bill';
import type SalesOrder from '../sales-orders/model';
import type TradePromoUsage from '../trade-promo-usages/model';
import { findOrderUsages, setHeldUntil } from '../trade-promo-usages/repository';
import TradePromo from './model';
import { lockTradePromo, sumGivenTo, sumUsed } from './repository';
import { ownRestOf, restOf } from './use';

const HOLD_MINUTES = 24 * 60;
// waktu yang cukup untuk menyelesaikan pembayaran yang dibuat di menit terakhir
const MIN_PAY_MINUTES = 15;

const minutesFromNow = (minutes: number): Date => new Date(Date.now() + minutes * 60_000);

/** Jatah promo ditahan 24 jam untuk yang harus lunas dulu. DP dan Tempo memang dibayar belakangan, jadi tidak dibatasi */
export const startHold = (order_id: string, payment_term: SalesOrder['payment_term'], t: Transaction) =>
  setHeldUntil(order_id, payment_term === 'full' ? minutesFromNow(HOLD_MINUTES) : null, t);

/** Uangnya sudah masuk, walau baru sebagian: jatahnya tetap milik customer ini */
export const keepHold = (order_id: string, t: Transaction) => setHeldUntil(order_id, null, t);

type HoldOrder = Pick<SalesOrder, 'status' | 'paid_at' | 'written_off_at' | 'transfer_proof_url' | 'transfer_reject_reason'>;

/** Sampai kapan jatahnya ditahan; null = tidak dibatasi waktu */
export const readHold = (usage: Pick<TradePromoUsage, 'held_until'> | undefined, order: HoldOrder): { until: Date; is_lapsed: boolean } | null => {
  if (!usage?.held_until || order.status !== 'confirmed' || isTransferToCheck(order)) return null;
  return { until: usage.held_until, is_lapsed: usage.held_until.getTime() <= Date.now() };
};

/** Sisa limit untuk SO yang jatahnya sudah lepas; fits = harga promonya masih bisa dipenuhi utuh */
const readAvailable = async (usage: TradePromoUsage, order: SalesOrder, t: Transaction): Promise<{ rest: number | null; isGoods: boolean; fits: boolean }> => {
  const promo = (await TradePromo.findByPk(usage.trade_promo_id, { transaction: t }))!;
  const rest = restOf(promo, (await sumUsed([promo.id], t))(promo.id));
  const own = ownRestOf(promo, (await sumGivenTo({ buyer_id: order.buyer_id, phone: order.contact_phone }, [promo.id], t))(promo.id));
  const isGoods = promo.form === 'goods';
  const covered = isGoods ? usage.covered_quantity : usage.covered_amount;
  const given = isGoods ? usage.given_quantity : usage.given_amount;
  return { rest, isGoods, fits: (rest === null || rest >= covered) && (own === null || own >= given) };
};

/** Untuk halaman tagihan: is_gone = jatahnya sudah dipakai pembeli lain, jadi customer jangan membayar dulu */
export const readInvoiceHold = (order: SalesOrder) =>
  sequelize.transaction(async (t) => {
    const [usage] = await findOrderUsages([order.id], t);
    const hold = readHold(usage, order);
    return hold && { ...hold, is_gone: hold.is_lapsed && !(await readAvailable(usage!, order, t)).fits };
  });

/**
 * Sebelum customer membayar: jatah yang sudah lepas diambil lagi kalau masih ada, supaya harga di invoice-nya tetap benar dan limitnya
 * tidak terlewati. Yang sudah terlanjur transfer tetap diterima buktinya; bagian yang limitnya sudah habis ditanggung usaha sendiri.
 * Balasannya sisa waktunya dalam menit, null = tidak dibatasi.
 */
export const renewHold = (order: SalesOrder, isTransferred: boolean): Promise<number | null> =>
  sequelize.transaction(async (t) => {
    const [found] = await findOrderUsages([order.id], t);
    if (!readHold(found, order)) return null;
    await lockTradePromo(found!.trade_promo_id, t);
    const [usage] = await findOrderUsages([order.id], t);
    const hold = readHold(usage, order);
    if (!hold) return null;
    if (!hold.is_lapsed) {
      const left = Math.floor((hold.until.getTime() - Date.now()) / 60_000);
      if (left < MIN_PAY_MINUTES) await setHeldUntil(order.id, minutesFromNow(MIN_PAY_MINUTES), t);
      return Math.max(left, MIN_PAY_MINUTES);
    }
    const { rest, isGoods, fits } = await readAvailable(usage!, order, t);
    if (!fits && !isTransferred) throw new ConflictError('Jatah promo pesanan ini sudah dipakai pembeli lain karena belum dibayar dalam 24 jam. Hubungi penjual untuk dibuatkan pesanan baru.');
    if (!fits && rest !== null) await usage!.update(isGoods ? { covered_quantity: Math.min(usage!.covered_quantity, Math.floor(rest)) } : { covered_amount: Math.min(usage!.covered_amount, rest) }, { transaction: t });
    await setHeldUntil(order.id, minutesFromNow(HOLD_MINUTES), t);
    return HOLD_MINUTES;
  });
