import type { Transaction } from 'sequelize';
import { readHold } from '../trade-promos/hold';
import type TradePromo from '../trade-promos/model';
import type TradePromoUsage from './model';
import { findReturnedGoods, type ReturnedGoods } from './repository';

// ready     → bisa diklaim sekarang
// claimed   → sudah masuk debit note
// undelivered → barangnya belum diterima semua
// returning → return-nya belum selesai, jadi jumlahnya masih bisa berubah
// empty     → tidak ada yang ditanggung: limitnya habis, atau barangnya di-return semua
// waiting   → pesanan toko online yang belum diterima atau ditolak penjual
// lapsed    → belum dibayar sampai lewat 24 jam, jadi jatahnya sudah lepas
// cancelled → SO-nya batal, limitnya sudah kembali
export type ClaimState = 'ready' | 'claimed' | 'undelivered' | 'returning' | 'empty' | 'waiting' | 'lapsed' | 'cancelled';
export type Claim = { state: ClaimState; amount: number; quantity: number };

type ClaimRule = Pick<TradePromo, 'form' | 'value' | 'products' | 'buy_quantity' | 'free_quantity'>;

/** Barang gratis yang tetap menjadi hak customer sesudah return */
const keptBonus = ({ products, buy_quantity, free_quantity }: ClaimRule, { covered_quantity, sales_order }: TradePromoUsage, refunded: Map<string, number>): number => {
  const kept = (isBonus: boolean) =>
    sales_order.items
      .filter(({ is_bonus, product_id }) => is_bonus === isBonus && (isBonus || products.some(({ id }) => id === product_id)))
      .reduce((sum, { id, quantity }) => sum + quantity - (refunded.get(id) ?? 0), 0);
  return Math.min(covered_quantity, kept(true), Math.floor(kept(false) / buy_quantity!) * free_quantity!);
};

/** Potongan atas barang yang tidak di-return, sebesar bagian yang ditanggung promo */
const keptDiscount = ({ given_amount, covered_amount, sales_order }: TradePromoUsage, refunded: Map<string, number>): number => {
  if (given_amount === 0) return 0;
  const kept = sales_order.items.reduce((sum, { id, quantity, price, normal_price }) => sum + (normal_price ? (quantity - (refunded.get(id) ?? 0)) * (Number(normal_price) - Number(price)) : 0), 0);
  return Math.min(covered_amount, Math.round((kept * covered_amount) / given_amount));
};

const countClaim = (promo: ClaimRule, usage: TradePromoUsage, refunded: Map<string, number>): Pick<Claim, 'amount' | 'quantity'> => {
  if (promo.form !== 'goods') return { amount: keptDiscount(usage, refunded), quantity: 0 };
  const quantity = keptBonus(promo, usage, refunded);
  return { quantity, amount: quantity * promo.value };
};

export const readClaim = (promo: ClaimRule, usage: TradePromoUsage, { refunded, pending }: ReturnedGoods): Claim => {
  const { status } = usage.sales_order;
  if (status === 'rejected' || status === 'cancelled') return { state: 'cancelled', amount: 0, quantity: 0 };
  if (status === 'waiting') return { state: 'waiting', ...countClaim(promo, usage, refunded) };
  if (readHold(usage, usage.sales_order)?.is_lapsed) return { state: 'lapsed', ...countClaim(promo, usage, refunded) };
  if (usage.debit_note_id) return { state: 'claimed', amount: usage.claimed_amount!, quantity: usage.claimed_quantity! };
  const claim = countClaim(promo, usage, refunded);
  if (status !== 'sent') return { state: 'undelivered', ...claim };
  if (pending.has(usage.sales_order_id)) return { state: 'returning', ...claim };
  return { state: claim.amount > 0 ? 'ready' : 'empty', ...claim };
};

export type UsageView = ReturnType<typeof toUsageView>;

const toUsageView = (usage: TradePromoUsage, claim: Claim) => ({
  id: usage.id,
  sales_order_id: usage.sales_order_id,
  so_no: usage.sales_order.so_no,
  customer: usage.sales_order.buyer_name,
  used_at: usage.created_at,
  received_at: usage.sales_order.sent_at,
  bought_quantity: usage.bought_quantity,
  given_amount: usage.given_amount,
  covered_amount: usage.covered_amount,
  given_quantity: usage.given_quantity,
  covered_quantity: usage.covered_quantity,
  debit_note_id: usage.debit_note_id,
  claim,
});

/** Yang dilaporkan ke supplier: hanya yang jatahnya benar-benar terpakai dan sudah diterima penjual */
export const isReportable = ({ claim }: UsageView): boolean => !['cancelled', 'waiting', 'lapsed'].includes(claim.state);

export const withClaims = async (promo: ClaimRule, usages: TradePromoUsage[], t?: Transaction): Promise<UsageView[]> => {
  const returned = await findReturnedGoods(usages.map(({ sales_order_id }) => sales_order_id), t);
  return usages.map((usage) => toUsageView(usage, readClaim(promo, usage, returned)));
};

/** Return sesudah diklaim tidak mengubah debit note yang sudah disetujui, tetapi penjual perlu tahu selisihnya */
export const findOverclaimed = async (promo: ClaimRule, usages: TradePromoUsage[], t?: Transaction): Promise<string[]> => {
  const { refunded } = await findReturnedGoods(usages.map(({ sales_order_id }) => sales_order_id), t);
  return usages.filter((usage) => countClaim(promo, usage, refunded).amount < (usage.claimed_amount ?? 0)).map(({ sales_order }) => sales_order.so_no);
};
