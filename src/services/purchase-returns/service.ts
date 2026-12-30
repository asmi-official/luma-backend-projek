import { Op, type WhereOptions } from 'sequelize';
import sequelize from '../../databases';
import { paidShare } from '../../utils/discount';
import type { JwtPayload } from '../../utils/jwt';
import { branchScope, resolveOwnerId } from '../access/service';
import { findClaimedPrices, type ClaimedPrice } from '../debit-note-items/repository';
import type { ReturnOrderListQuery } from '../return-orders/types';
import { parseReturnStatus } from '../return-orders/validation';
import { readOwnReturn } from './lock';
import { findAllPurchaseReturns, findRemainingPayables, findReturnableAmounts, findReturnableOrders, searchPurchaseReturns } from './repository';

export const getPurchaseReturnService = (id: string, requester: JwtPayload) => sequelize.transaction((t) => readOwnReturn(id, requester, t));

export const getPurchaseReturnsService = async (requester: JwtPayload, { status, company_id, search }: ReturnOrderListQuery, page: number, limit: number) => {
  const state = parseReturnStatus(status);
  return sequelize.transaction(async (t) => {
    const conditions: WhereOptions[] = [await branchScope(requester, await resolveOwnerId(requester, t), company_id, t)];
    if (state) conditions.push({ status: state });
    if (search?.trim()) conditions.push(searchPurchaseReturns(search.trim()));
    return findAllPurchaseReturns({ [Op.and]: conditions }, page, limit, t);
  });
};

/** Untuk form: jumlah di atas `unclaimed` kembali dengan `agreed_price`, karena selisih harganya sudah ditagih. null = harga PO biasa. `share` = bagian harga yang dibayar sesudah potongan supplier */
export const toCorrection = (claim: ClaimedPrice | undefined, share: number) => (claim ? { unclaimed: claim.unclaimed, agreed_price: claim.agreed_price * share } : null);

/** PO yang bisa dipilih di form, dengan jumlah tiap barang yang masih bisa dikembalikan */
export const getReturnableOrdersService = async (requester: JwtPayload, { company_id, search }: ReturnOrderListQuery, page: number, limit: number) =>
  sequelize.transaction(async (t) => {
    const scope = await branchScope(requester, await resolveOwnerId(requester, t), company_id, t);
    const { rows, count } = await findReturnableOrders(scope, search?.trim(), page, limit, t);
    const remaining = await findRemainingPayables(rows.map(({ id }) => id), t);
    const rest = await findReturnableAmounts(rows.map(({ id }) => id), t);
    const claimed = await findClaimedPrices(rows.map(({ id }) => id), t);
    return {
      count,
      rows: rows.map(({ id, po_no, supplier_name, supplier_contact, paid_at, items, total, discount_amount }) => ({
        id,
        po_no,
        supplier_name,
        supplier_contact,
        is_paid: paid_at !== null,
        remaining: remaining.get(id) ?? 0,
        items: items.map(({ id: item_id, name, unit, pack_unit, pack_size, price }) => ({ item_id, name, unit, pack_unit, pack_size, price: price * paidShare({ total, discount_amount }), claimed: toCorrection(claimed.get(item_id), paidShare({ total, discount_amount })), rest: rest.get(item_id) ?? 0 })),
      })),
    };
  });
