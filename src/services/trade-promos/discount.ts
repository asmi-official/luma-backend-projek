import { toUnitPrice } from '../../utils/pack';
import { roundMoney } from '../../utils/quantity';
import type { OrderLine } from '../sales-orders/lines';
import type TradePromo from './model';

export type PromoRule = Pick<TradePromo, 'form' | 'value' | 'products' | 'min_quantity' | 'buy_quantity' | 'free_quantity' | 'free_product'>;

/** Rupiah untuk potongan, jumlah barang untuk goods */
export type Benefit = { bought: number; full: number; given: number; covered: number };

const joins = ({ products }: PromoRule, { product_id }: Pick<OrderLine, 'product_id'>): boolean => products.some(({ id }) => id === product_id);

export const countBought = (rule: PromoRule, lines: OrderLine[]): number => lines.filter((line) => joins(rule, line)).reduce((sum, { quantity }) => sum + quantity, 0);

/** Yang seharusnya didapat customer sebelum melihat sisa limitnya. 0 = syaratnya belum terpenuhi */
const fullBenefit = (rule: PromoRule, lines: OrderLine[], bought: number): number => {
  const { form, value, min_quantity, buy_quantity, free_quantity } = rule;
  if (bought < min_quantity) return 0;
  if (form === 'goods') return Math.floor(bought / buy_quantity!) * free_quantity!;
  if (form === 'amount') return Math.round(bought * value);
  return Math.round((lines.filter((line) => joins(rule, line)).reduce((sum, { subtotal }) => sum + subtotal, 0) * value) / 100);
};

/** rest = sisa limitnya, null = tanpa batas. payRest = selisihnya ditanggung usaha sendiri */
export const readBenefit = (rule: PromoRule, lines: OrderLine[], rest: number | null, payRest: boolean): Benefit => {
  const bought = countBought(rule, lines);
  const full = fullBenefit(rule, lines, bought);
  const covered = rest === null ? full : Math.min(full, Math.max(0, Math.floor(rest)));
  return { bought, full, covered, given: payRest ? full : covered };
};

/** Potongannya dibagi menurut nilai tiap baris; pembulatannya masuk ke baris terakhir supaya jumlahnya pas */
const cutPrices = (rule: PromoRule, lines: OrderLine[], amount: number): OrderLine[] => {
  const cut = lines.filter((line) => joins(rule, line));
  const total = cut.reduce((sum, { subtotal }) => sum + subtotal, 0);
  let rest = amount;
  return lines.map((line) => {
    if (!cut.includes(line)) return line;
    const share = line === cut[cut.length - 1] ? rest : Math.floor((amount * line.subtotal) / total);
    rest -= share;
    const subtotal = roundMoney(line.subtotal - share);
    return { ...line, normal_price: line.price, price: toUnitPrice(subtotal, line.quantity), subtotal };
  });
};

/** Namanya ikut tercetak di invoice, surat jalan, dan return, jadi gudang dan customer tahu baris ini bonusnya */
export const toBonusName = (name: string): string => `${name} (Bonus)`;

const bonusLine = ({ free_product }: PromoRule, { company_id }: OrderLine, quantity: number): OrderLine => ({
  company_id,
  product_id: free_product!.id,
  material_name: free_product!.id === null && free_product!.source === 'material' ? free_product!.name : null,
  product_name: toBonusName(free_product!.name),
  unit: free_product!.unit,
  pack_unit: null,
  pack_size: null,
  quantity,
  price: 0,
  is_bonus: true,
  lead_time_days: null,
  subtotal: 0,
});

/** Baris SO sesudah promonya */
export const applyBenefit = (rule: PromoRule, lines: OrderLine[], given: number): OrderLine[] => {
  if (given === 0) return lines;
  return rule.form === 'goods' ? [...lines, bonusLine(rule, lines[0]!, given)] : cutPrices(rule, lines, given);
};

/** Potongan yang sudah tercatat di satu SO, dari harga normal dan harga yang dibayar */
export const discountOf = (items: { quantity: number; price: string | number; normal_price?: string | number | null }[]): number =>
  Math.round(items.reduce((sum, { quantity, price, normal_price }) => sum + (normal_price ? quantity * (Number(normal_price) - Number(price)) : 0), 0));
