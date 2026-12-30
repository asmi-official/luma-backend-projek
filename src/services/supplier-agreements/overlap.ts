import sequelize from '../../databases';
import { invalid } from '../../utils/app-error';
import type { JwtPayload } from '../../utils/jwt';
import { assertUuid } from '../../utils/quantity';
import { resolveBranch, resolveOwnerId } from '../access/service';
import { findCurrentPrices } from './repository';

export type OverlapQuery = { company_id?: string; supplier_id?: string; names?: string | string[] };

const readNames = (value: OverlapQuery['names']): string[] => {
  const names = (Array.isArray(value) ? value : (value ?? '').split(',')).map((name) => name.trim().toLowerCase()).filter(Boolean);
  if (names.length === 0 || names.length > 50) throw invalid('names', 'Sebutkan 1 sampai 50 nama barang');
  return names;
};

/**
 * Barang promo yang sudah punya harga sepakat dengan supplier yang sama. Harganya sudah dipotong di PO, jadi kalau dipromokan
 * dan diklaim lagi, potongannya bisa dobel. Hanya peringatan: kalau memang disepakati dua-duanya, promonya tetap boleh dibuat.
 */
export const getPriceOverlapService = (requester: JwtPayload, query: OverlapQuery) =>
  sequelize.transaction(async (t) => {
    const branch = await resolveBranch(requester, await resolveOwnerId(requester, t), query.company_id, t);
    const supplier_id = assertUuid(query.supplier_id, 'supplier_id', 'Supplier');
    const names = readNames(query.names);
    const prices = await findCurrentPrices(branch.id, supplier_id, t);
    return prices.filter(({ name }) => names.includes(name.trim().toLowerCase())).map(({ name, unit, price, agreement_no }) => ({ name, unit, price, agreement_no }));
  });

