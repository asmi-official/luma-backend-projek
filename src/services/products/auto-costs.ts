import type { Transaction } from 'sequelize';
import sequelize from '../../databases';
import { NotFoundError } from '../../utils/app-error';
import { parseIds } from '../access/copy-branches';
import { resolveBranch, resolveOwnerId } from '../access/service';
import { readCostSuggestions, startAutoCost } from './costing';
import { enableAutoCost } from './costing-repository';
import { findBranchProducts } from './repository';
import type { AutoCostInput } from './types';

type Requester = { user_id: string; role: string; email: string };

const readBranchId = async (requester: Requester, company_id: unknown, t: Transaction): Promise<string> =>
  (await resolveBranch(requester, await resolveOwnerId(requester, t), company_id as string | undefined, t)).id;

/** Produk lama yang modalnya sudah bisa dihitung dari bahan, dengan modal lama dan barunya */
export const getCostSuggestionsService = (requester: Requester, company_id: unknown) =>
  sequelize.transaction(async (t) => readCostSuggestions(await readBranchId(requester, company_id, t), t));

/** Modal produk yang dipilih mulai dihitung dari bahan. Penjualan yang sudah tercatat tidak berubah */
export const applyAutoCostsService = async (input: AutoCostInput, requester: Requester) => {
  const ids = parseIds(input.product_ids, 'product_ids', 'Produk');
  return sequelize.transaction(async (t) => {
    const products = await findBranchProducts(await readBranchId(requester, input.company_id, t), ids, t);
    if (products.length !== ids.length) throw new NotFoundError('Produk tidak ditemukan');
    await enableAutoCost(ids, requester.email, t);
    await startAutoCost(products, t);
    return { updated: ids.length };
  });
};
