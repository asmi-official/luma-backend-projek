import { rupiah, writeDay } from '../../utils/pdf';
import { formatQuantity } from '../../utils/quantity';
import { wibDate, wibDayStart } from '../../utils/time';
import type TradePromo from './model';

export type PromoTerms = Pick<
  TradePromo,
  'form' | 'value' | 'products' | 'min_quantity' | 'buy_quantity' | 'free_quantity' | 'free_product' | 'budget' | 'max_per_customer' | 'starts_on' | 'ends_on' | 'claim_until' | 'customers' | 'funded_by'
>;

export const writeDate = (date: string): string => writeDay(wibDayStart(date));

/** "5% per barang", "Rp 1.000 per botol", atau "Setiap beli 100 botol gratis 5 botol Parfum Rose" */
export const describeBenefit = ({ form, value, products, buy_quantity, free_quantity, free_product }: PromoTerms): string => {
  if (form === 'percent') return `Potongan ${formatQuantity(value)}%`;
  if (form === 'amount') return `Potongan ${rupiah(value)} per ${[...new Set(products.map(({ unit }) => unit))].join('/')}`;
  return `Setiap beli ${formatQuantity(buy_quantity!)} ${products[0]!.unit} gratis ${formatQuantity(free_quantity!)} ${free_product!.unit} ${free_product!.name}`;
};

const writeAmount = ({ form, free_product }: PromoTerms, amount: number | string): string => (form === 'goods' ? `${formatQuantity(Number(amount))} ${free_product!.unit}` : rupiah(amount));

export const describeBudget = (promo: PromoTerms): string => (promo.budget === null ? 'Tanpa batas' : writeAmount(promo, promo.budget));

/** "5 botol gratis" atau "Rp 50.000" */
export const describeOwnLimit = (promo: PromoTerms): string | null =>
  promo.max_per_customer === null ? null : `${writeAmount(promo, promo.max_per_customer)}${promo.form === 'goods' ? ' gratis' : ''}`;

const listed = (names: string[]): string => (names.length > 5 ? `${names.slice(0, 5).join(', ')}, dan ${names.length - 5} lainnya` : names.join(', '));

/** Isi kesepakatannya, sama di PDF, link supplier, dan halaman cek */
export const describeTerms = (promo: PromoTerms): { label: string; value: string }[] => {
  const { form, value, products, min_quantity, starts_on, ends_on, claim_until, customers, funded_by } = promo;
  return [
    { label: 'Barang', value: products.map(({ name }) => name).join(', ') },
    { label: form === 'goods' ? 'Bonus' : 'Potongan customer', value: describeBenefit(promo) },
    ...(form !== 'goods' && min_quantity > 1 ? [{ label: 'Syarat', value: `Minimal ${formatQuantity(min_quantity)} ${products[0]!.unit} per Sales Order` }] : []),
    { label: 'Berlaku', value: `${writeDate(starts_on)} sampai ${writeDate(ends_on)}` },
    { label: form === 'goods' ? 'Limit barang gratis' : 'Limit uang', value: describeBudget(promo) },
    ...(promo.max_per_customer === null ? [] : [{ label: 'Maksimal per customer', value: describeOwnLimit(promo)! }]),
    ...(form === 'goods' && funded_by === 'supplier' ? [{ label: 'Kalau diganti uang', value: `${rupiah(value)} per ${promo.free_product!.unit} gratis` }] : []),
    // nomor WhatsApp customer tidak pernah ditulis untuk supplier
    { label: 'Boleh untuk', value: customers ? listed(customers.map(({ name }) => name)) : 'Semua customer' },
    ...(claim_until ? [{ label: 'Batas klaim', value: writeDate(claim_until) }] : []),
  ];
};

/** Belum mulai, berjalan, atau sudah lewat; hanya untuk promo yang sudah resmi */
export const periodOf = ({ starts_on, ends_on }: Pick<TradePromo, 'starts_on' | 'ends_on'>, today = wibDate(new Date())): 'upcoming' | 'running' | 'ended' => {
  if (today < starts_on) return 'upcoming';
  return today > ends_on ? 'ended' : 'running';
};
