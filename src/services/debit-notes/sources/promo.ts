import type { Transaction } from 'sequelize';
import { ConflictError, invalid } from '../../../utils/app-error';
import { rupiah } from '../../../utils/pdf';
import { assertUuid, formatQuantity } from '../../../utils/quantity';
import { wibDate } from '../../../utils/time';
import { withClaims, type UsageView } from '../../trade-promo-usages/claim';
import { attachUsages, findUsages, releaseUsages } from '../../trade-promo-usages/repository';
import type TradePromo from '../../trade-promos/model';
import { lockOwnPromo } from '../../trade-promos/service';
import type { ClaimSource } from './types';

const MAX_ORDERS = 500;

const parseUsageIds = (value: unknown): string[] => {
  if (!Array.isArray(value) || value.length === 0) throw invalid('usage_ids', 'Pilih Sales Order yang diklaim minimal 1');
  if (value.length > MAX_ORDERS) throw invalid('usage_ids', `Maksimal ${MAX_ORDERS} Sales Order per debit note`);
  return [...new Set(value.map((id, i) => assertUuid(id, `usage_ids[${i}]`, 'Sales Order').toLowerCase()))];
};

const assertClaimable = (promo: TradePromo): void => {
  if (promo.funded_by !== 'supplier') throw new ConflictError('Promo ini ditanggung sendiri, jadi tidak ada yang diklaim');
  if (!promo.approved_at) throw new ConflictError('Promo ini belum disetujui supplier');
  if (promo.claim_until! < wibDate(new Date())) throw new ConflictError('Batas klaim promo ini sudah lewat');
};

const REASONS: Partial<Record<UsageView['claim']['state'], string>> = {
  claimed: 'sudah masuk debit note lain',
  undelivered: 'barangnya belum diterima semua',
  returning: 'return-nya belum selesai',
  empty: 'tidak ada lagi yang bisa diklaim',
  cancelled: 'sudah batal',
};

/** Jumlahnya selalu dihitung server dari barang yang diterima customer dikurangi return */
const readClaims = async (promo: TradePromo, ids: string[], t: Transaction): Promise<UsageView[]> => {
  const usages = await withClaims(promo, await findUsages({ trade_promo_id: promo.id, id: ids }, t), t);
  if (usages.length !== ids.length) throw invalid('usage_ids', 'Ada Sales Order yang tidak memakai promo ini');
  const blocked = usages.find(({ claim }) => claim.state !== 'ready');
  if (blocked) throw new ConflictError(`${blocked.so_no} ${REASONS[blocked.claim.state]}`);
  return usages;
};

const sumClaims = (promo: TradePromo, usages: UsageView[]) => {
  const quantity = usages.reduce((sum, { claim }) => sum + claim.quantity, 0);
  return {
    amount: usages.reduce((sum, { claim }) => sum + claim.amount, 0),
    ...(promo.form === 'goods' ? { quantity, unit_value: promo.value } : { quantity: null, unit_value: null }),
  };
};

const summarize = (promo: TradePromo, { amount, quantity }: { amount: number; quantity: number | null }, orders: number): string =>
  `${quantity === null ? rupiah(amount) : `${formatQuantity(quantity)} ${promo.free_product!.unit}`} dari ${orders} Sales Order`;

const toClaimed = (usages: UsageView[]) => usages.map(({ id, claim: { amount, quantity } }) => ({ id, amount, quantity }));

/** Promo dan bonus yang sudah dipakai di Sales Order */
export const promoSource: ClaimSource = {
  prepare: async ({ input, note_id, requester }, t) => {
    const promo = await lockOwnPromo(assertUuid(input.trade_promo_id, 'trade_promo_id', 'Promo'), requester, t);
    assertClaimable(promo);
    // yang sedang diubah dilepas dulu, supaya SO-nya terbaca belum diklaim
    await releaseUsages(note_id, t);
    const usages = await readClaims(promo, parseUsageIds(input.usage_ids), t);
    const total = sumClaims(promo, usages);
    const { owner_id, company_id, supplier_id, supplier_name, supplier_contact, supplier_phone } = promo;
    return {
      party: { owner_id, company_id, supplier_id: supplier_id!, supplier_name: supplier_name!, supplier_contact: supplier_contact!, supplier_phone: supplier_phone! },
      claimed: { type: promo.form === 'goods' ? 'bonus' : 'promo', trade_promo_id: promo.id, ...total },
      summary: summarize(promo, total, usages.length),
      save: () => attachUsages(note_id, toClaimed(usages), t),
    };
  },
  release: releaseUsages,
};
