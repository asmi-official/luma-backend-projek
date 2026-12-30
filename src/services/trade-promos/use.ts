import type { Transaction } from 'sequelize';
import sequelize from '../../databases';
import { ConflictError, invalid } from '../../utils/app-error';
import type { JwtPayload } from '../../utils/jwt';
import { assertUuid, formatQuantity } from '../../utils/quantity';
import { wibDate } from '../../utils/time';
import { resolveBranch, resolveOwnerId } from '../access/service';
import { assertOwner } from '../customer-credits/service';
import { findProductsByIds } from '../products/repository';
import { readOrderLines, sumLines, type OrderLine } from '../sales-orders/lines';
import type { OrderItemInput } from '../sales-orders/types';
import { parseOrderItems } from '../sales-orders/validation';
import { createUsage } from '../trade-promo-usages/repository';
import { parsePhone } from '../transactions/validation';
import { describeBenefit } from './describe';
import { applyBenefit, countBought, readBenefit, type Benefit } from './discount';
import type TradePromo from './model';
import { findUsablePromos, lockTradePromo, sumGivenTo, sumUsed, type PromoUsed } from './repository';
import type { OrderPromoInput } from './types';

type Buyer = { owner_id: string; company_id: string; contact_phone: string };

const isFor = ({ customers }: TradePromo, phone: string): boolean => customers === null || customers.some((customer) => customer.phone === phone);

export const restOf = ({ budget, form }: TradePromo, used: PromoUsed): number | null => (budget === null ? null : Math.max(0, budget - (form === 'goods' ? used.quantity : used.amount)));

/** Sisa jatah satu customer, null = tidak dibatasi */
export const ownRestOf = ({ max_per_customer }: TradePromo, given: number): number | null => (max_per_customer === null ? null : Math.max(0, max_per_customer - given));

export const lowest = (rest: number | null, own: number | null): number | null => (rest === null ? own : own === null ? rest : Math.min(rest, own));

/** Yang membatasi adalah jatah customer-nya, bukan limit promonya */
export const isOwnLimit = (rest: number | null, own: number | null): boolean => own !== null && (rest === null || own <= rest);

/** Harga barangnya harus tetap ada sisanya, karena tagihan Rp 0 tidak bisa dibayar */
export const isTooBig = ({ form, products }: TradePromo, lines: OrderLine[], given: number): boolean =>
  form !== 'goods' && given >= sumLines(lines.filter(({ product_id }) => products.some(({ id }) => id === product_id)));

export const toUsage = ({ form }: TradePromo, { bought, given, covered }: Benefit) => ({
  bought_quantity: bought,
  given_amount: form === 'goods' ? 0 : given,
  covered_amount: form === 'goods' ? 0 : covered,
  given_quantity: form === 'goods' ? given : 0,
  covered_quantity: form === 'goods' ? covered : 0,
});

export type OrderPromo = { lines: OrderLine[]; save: (sales_order_id: string, t: Transaction) => Promise<void> };

const parsePayRest = ({ over_limit }: OrderPromoInput, requester: JwtPayload): boolean => {
  if (over_limit === undefined || over_limit === 'limit') return false;
  if (over_limit !== 'self') throw invalid('over_limit', 'Pilih potongan sebatas sisa limit, atau selisihnya ditanggung sendiri');
  assertOwner(requester, 'menanggung selisih promo yang limitnya habis');
  return true;
};

const requirePromo = async (id: string, { company_id, contact_phone }: Buyer, t: Transaction): Promise<TradePromo> => {
  await lockTradePromo(id, t);
  const promo = (await findUsablePromos(company_id, wibDate(new Date()), t)).find((row) => row.id === id);
  if (!promo) throw new ConflictError('Promo ini sudah tidak berlaku. Pilih promo lain, atau buat pesanannya tanpa promo');
  if (!isFor(promo, contact_phone)) throw new ConflictError(`${promo.name} tidak berlaku untuk customer ini`);
  return promo;
};

/** Menerapkan promo yang dipilih ke baris SO. Pemakaiannya disimpan pemanggil sesudah SO-nya ada, lewat `save` */
export const applyOrderPromo = async (input: OrderPromoInput, buyer: Buyer, lines: OrderLine[], requester: JwtPayload, t: Transaction): Promise<OrderPromo> => {
  if (input.trade_promo_id === undefined || input.trade_promo_id === null) return { lines, save: async () => undefined };
  const promo = await requirePromo(assertUuid(input.trade_promo_id, 'trade_promo_id', 'Promo').toLowerCase(), buyer, t);
  const rest = restOf(promo, (await sumUsed([promo.id], t))(promo.id));
  const own = ownRestOf(promo, (await sumGivenTo({ buyer_id: null, phone: buyer.contact_phone }, [promo.id], t))(promo.id));
  const benefit = readBenefit(promo, lines, lowest(rest, own), parsePayRest(input, requester));
  if (benefit.full === 0) throw new ConflictError(`Syarat ${promo.name} belum terpenuhi: ${describeRequirement(promo)}`);
  if (benefit.given === 0) throw new ConflictError(isOwnLimit(rest, own) ? `Jatah ${promo.name} untuk customer ini sudah habis` : `Limit ${promo.name} sudah habis`);
  if (isTooBig(promo, lines, benefit.given)) throw new ConflictError(`Potongan ${promo.name} lebih besar dari harga barangnya`);
  if (promo.form === 'goods' && (await findProductsByIds([promo.free_product!.id], buyer.owner_id, t)).length === 0) throw new ConflictError(`Barang gratis di ${promo.name} sudah dihapus dari Produk`);
  return {
    lines: applyBenefit(promo, lines, benefit.given),
    save: async (sales_order_id, transaction) => {
      await createUsage({ trade_promo_id: promo.id, sales_order_id, ...toUsage(promo, benefit), owner_id: buyer.owner_id }, transaction);
    },
  };
};

const describeRequirement = ({ min_quantity, products }: TradePromo): string => `minimal ${formatQuantity(min_quantity)} ${products[0]!.unit} ${products.length === 1 ? products[0]!.name : 'barang promo'}`;

type PreviewInput = { company_id?: string; customer_phone?: string; items?: OrderItemInput[] };

const readPhone = (value: string | undefined): string => {
  try {
    return parsePhone(value, 'customer_phone', 'Nomor WhatsApp');
  } catch {
    // nomornya belum selesai diketik; promo untuk customer tertentu belum ditawarkan
    return '';
  }
};

/** Promo yang cocok dengan isi form Sales Order, dengan potongan dan sisa limitnya. Hitungannya sama dengan saat SO disimpan */
export const previewOrderPromosService = async (input: PreviewInput | undefined, requester: JwtPayload) => {
  const amounts = parseOrderItems(input?.items);
  const phone = readPhone(input?.customer_phone);
  return sequelize.transaction(async (t) => {
    const branch = await resolveBranch(requester, await resolveOwnerId(requester, t), input?.company_id, t);
    const promos = (await findUsablePromos(branch.id, wibDate(new Date()), t)).filter((promo) => isFor(promo, phone));
    if (promos.length === 0) return [];
    const lines = await readOrderLines(amounts, [branch.id], t);
    const ids = promos.map(({ id }) => id);
    const usedOf = await sumUsed(ids, t);
    const givenOf = await sumGivenTo({ buyer_id: null, phone }, ids, t);
    return promos.filter((promo) => countBought(promo, lines) > 0).map((promo) => toPreview(promo, lines, usedOf(promo.id), givenOf(promo.id)));
  });
};

const toPreview = (promo: TradePromo, lines: OrderLine[], used: PromoUsed, given: number) => {
  const rest = restOf(promo, used);
  const own = ownRestOf(promo, given);
  const { full, covered } = readBenefit(promo, lines, lowest(rest, own), false);
  const { id, promo_no, name, form, funded_by, supplier_name, ends_on, min_quantity, products, free_product } = promo;
  return {
    id,
    promo_no,
    name,
    form,
    funded_by,
    supplier_name,
    ends_on,
    min_quantity,
    unit: products[0]!.unit,
    free_product,
    benefit: describeBenefit(promo),
    rest,
    own_rest: own,
    is_own_limit: isOwnLimit(rest, own),
    full,
    covered,
    // null = belum bisa dipakai
    blocked: full === 0 ? describeRequirement(promo) : isTooBig(promo, lines, full) ? 'potongannya lebih besar dari harga barangnya' : null,
    total: sumLines(applyBenefit(promo, lines, covered)),
    full_total: sumLines(applyBenefit(promo, lines, full)),
  };
};
