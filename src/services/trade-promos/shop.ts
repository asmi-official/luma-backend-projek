import type { Transaction } from 'sequelize';
import { toUnitPrice } from '../../utils/pack';
import { rupiah } from '../../utils/pdf';
import { formatQuantity } from '../../utils/quantity';
import { wibDate } from '../../utils/time';
import { findProductsByIds } from '../products/repository';
import type Product from '../products/model';
import { sumLines, type OrderLine } from '../sales-orders/lines';
import { findUserById } from '../users/repository';
import { createUsages } from '../trade-promo-usages/repository';
import { describeBenefit, describeOwnLimit } from './describe';
import { applyBenefit, countBought, readBenefit, type Benefit } from './discount';
import type TradePromo from './model';
import { findUsablePromos, sumGivenTo, sumUsed, type PromoBuyer } from './repository';
import { isOwnLimit, isTooBig, lowest, ownRestOf, restOf, toUsage } from './use';

/** Promo yang dipakai otomatis di toko online, dengan sisa limitnya dan sisa jatah pembelinya */
export type ShopPromo = { promo: TradePromo; rest: number | null; own: number | null; free_price: number };

/** Dikenali dari akunnya, bukan dari nomor WhatsApp yang diketik di pesanan */
export const readPromoBuyer = async (user_id: string, t: Transaction): Promise<PromoBuyer> => ({ buyer_id: user_id, phone: (await findUserById(user_id, t))?.phone ?? '' });

const unitPrice = ({ bulk_price, pack_price, pack_size, sell_price }: Product): number =>
  Number(bulk_price) || (pack_price && pack_size ? toUnitPrice(Number(pack_price), pack_size) : Number(sell_price));

/**
 * Promo yang berlaku untuk semua customer dan limitnya masih ada. Promo untuk customer tertentu tidak ikut: nomor
 * WhatsApp di toko online diketik sendiri, jadi tidak membuktikan siapa pemesannya. Admin memasangnya lewat Buat SO.
 */
export const findShopPromos = async (company_ids: string[], owner_id: string, t: Transaction, { buyer = null, lock = false }: { buyer?: PromoBuyer | null; lock?: boolean } = {}): Promise<ShopPromo[]> => {
  const promos = (await findUsablePromos(company_ids, wibDate(new Date()), t, lock)).filter(({ customers }) => customers === null);
  if (promos.length === 0) return [];
  const ids = promos.map(({ id }) => id);
  const usedOf = await sumUsed(ids, t);
  const givenOf = buyer ? await sumGivenTo(buyer, ids, t) : () => 0;
  const freeIds = [...new Set(promos.flatMap(({ free_product }) => free_product?.id ?? []))];
  const free = new Map((freeIds.length ? await findProductsByIds(freeIds, owner_id, t) : []).map((product) => [product.id, product]));
  return promos
    .map((promo) => {
      const product = promo.free_product && free.get(promo.free_product.id);
      return { promo, rest: restOf(promo, usedOf(promo.id)), own: ownRestOf(promo, givenOf(promo.id)), free_price: product ? unitPrice(product) : 0 };
    })
    // barang gratis yang sudah dihapus dari Produk tidak bisa dijanjikan lagi
    .filter(({ promo, rest }) => (rest === null || rest >= 1) && (!promo.free_product || free.has(promo.free_product.id)));
};

const describeLabel = ({ form, value, products, buy_quantity, free_quantity }: TradePromo): string => {
  if (form === 'percent') return `Diskon ${formatQuantity(value)}%`;
  if (form === 'amount') return `Hemat ${rupiah(value)}/${products[0]!.unit}`;
  return `Beli ${formatQuantity(buy_quantity!)} gratis ${formatQuantity(free_quantity!)}`;
};

/** "Tinggal 20 botol gratis". null = tanpa batas, jadi tidak ada yang perlu dikejar */
export const describeLeft = ({ form, value, products, free_product }: TradePromo, rest: number | null): string | null => {
  if (rest === null) return null;
  if (form === 'goods') return `Tinggal ${formatQuantity(Math.floor(rest))} ${free_product!.unit} gratis`;
  if (form === 'percent') return `Sisa potongan ${rupiah(rest)}`;
  return `Tinggal untuk ${formatQuantity(Math.max(1, Math.floor(rest / value)))} ${products[0]!.unit}`;
};

const needed = ({ form, min_quantity, buy_quantity }: TradePromo): number => (form === 'goods' ? Math.max(min_quantity, buy_quantity!) : min_quantity);

/** Label per produk. Yang syaratnya paling ringan ditampilkan kalau satu produk punya beberapa promo */
export const labelProducts = (promos: ShopPromo[]) => {
  const labels = new Map<string, { name: string; label: string; benefit: string; min_quantity: number; ends_on: string; left: string | null; max_per_customer: string | null }>();
  for (const { promo, rest } of [...promos].sort((a, b) => needed(a.promo) - needed(b.promo))) {
    const label = { name: promo.name, label: describeLabel(promo), benefit: describeBenefit(promo), min_quantity: needed(promo), ends_on: promo.ends_on, left: describeLeft(promo, rest), max_per_customer: describeOwnLimit(promo) };
    for (const { id } of promo.products) if (!labels.has(id)) labels.set(id, label);
  }
  return labels;
};

type Candidate = { promo: TradePromo; benefit: Benefit; saving: number; is_own_limit: boolean };

const readCandidate = ({ promo, rest, own, free_price }: ShopPromo, lines: OrderLine[]): Candidate => {
  const benefit = readBenefit(promo, lines, lowest(rest, own), false);
  return { promo, benefit, is_own_limit: isOwnLimit(rest, own), saving: promo.form === 'goods' ? benefit.given * free_price : benefit.given };
};

export type BranchPromo = { best: Candidate | null; others: number; next: { promo: TradePromo; missing: number } | null; used_up: TradePromo | null };

/** Satu SO memakai satu promo, yang paling hemat. `next` = yang paling dekat syaratnya kalau belum ada yang terpenuhi, `used_up` = jatah pembelinya sudah habis */
export const pickPromo = (promos: ShopPromo[], lines: OrderLine[]): BranchPromo => {
  const touched = promos.filter(({ promo }) => countBought(promo, lines) > 0).map((row) => readCandidate(row, lines));
  const usable = touched.filter(({ promo, benefit }) => benefit.given > 0 && !isTooBig(promo, lines, benefit.given)).sort((a, b) => b.saving - a.saving);
  const waiting = touched
    .map(({ promo, benefit }) => ({ promo, missing: needed(promo) - benefit.bought }))
    .filter(({ missing }) => missing > 0)
    .sort((a, b) => a.missing - b.missing);
  const spent = touched.find(({ benefit, is_own_limit }) => benefit.full > 0 && benefit.given === 0 && is_own_limit);
  const next = usable.length === 0 ? (waiting[0] ?? null) : null;
  return { best: usable[0] ?? null, others: Math.max(0, usable.length - 1), next, used_up: usable.length === 0 && !next ? (spent?.promo ?? null) : null };
};

const pickPerBranch = (promos: ShopPromo[], lines: OrderLine[]) =>
  [...new Set(lines.map(({ company_id }) => company_id))].map((company_id) => {
    const own = lines.filter((line) => line.company_id === company_id);
    return { company_id, lines: own, ...pickPromo(promos.filter(({ promo }) => promo.company_id === company_id), own) };
  });

/** "Potongan 5% untuk minimal 100 botol Kopi", tanpa nama supplier yang menanggungnya */
const describeOffer = (promo: TradePromo): string => {
  if (promo.form === 'goods' || promo.min_quantity <= 1) return describeBenefit(promo);
  const [first, ...others] = promo.products;
  return `${describeBenefit(promo)} untuk minimal ${formatQuantity(promo.min_quantity)} ${first!.unit} ${others.length ? 'barang promo' : first!.name}`;
};

/** Yang dilihat pembeli di keranjang; hitungannya sama dengan saat pesanannya dikirim */
export const describeCartPromos = (promos: ShopPromo[], lines: OrderLine[]) =>
  pickPerBranch(promos, lines).flatMap(({ company_id, lines: own, best, others, next, used_up }) => {
    const promo = best?.promo ?? next?.promo ?? used_up;
    if (!promo) return [];
    const { given = 0, full = 0 } = best?.benefit ?? {};
    return [
      {
        company_id,
        name: promo.name,
        benefit: describeOffer(promo),
        discount: best && promo.form !== 'goods' ? sumLines(own) - sumLines(applyBenefit(promo, own, given)) : 0,
        free: best && promo.free_product ? { name: promo.free_product.name, quantity: given, unit: promo.free_product.unit } : null,
        missing: next?.missing ?? 0,
        unit: promo.products[0]!.unit,
        is_limited: given < full,
        is_own_limit: best?.is_own_limit ?? false,
        is_used_up: used_up !== null,
        has_others: others > 0,
      },
    ];
  });

/** Memasang promonya ke pesanan toko online. Pemakaiannya disimpan pemanggil sesudah SO-nya ada, lewat `save` */
export const applyShopPromos = async (company_ids: string[], owner_id: string, buyer: PromoBuyer, lines: OrderLine[], t: Transaction) => {
  const branches = pickPerBranch(await findShopPromos(company_ids, owner_id, t, { buyer, lock: true }), lines);
  const save = (orders: { id: string; company_id: string }[]) => {
    const orderIds = new Map(orders.map(({ id, company_id }) => [company_id, id]));
    return createUsages(
      branches.flatMap(({ company_id, best }) => (best ? [{ trade_promo_id: best.promo.id, sales_order_id: orderIds.get(company_id)!, owner_id, ...toUsage(best.promo, best.benefit) }] : [])),
      t
    );
  };
  return { lines: branches.flatMap(({ lines: own, best }) => (best ? applyBenefit(best.promo, own, best.benefit.given) : own)), save };
};
