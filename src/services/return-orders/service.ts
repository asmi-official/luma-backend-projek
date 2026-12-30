import { Op, type WhereOptions } from 'sequelize';
import sequelize from '../../databases';
import type { JwtPayload } from '../../utils/jwt';
import { branchScope, resolveOwnerId } from '../access/service';
import { readReturnView, withStock } from './lock';
import { findAllReturnOrders, searchReturns } from './repository';
import type { ReturnOrderListQuery } from './types';
import { parseReturnStatus } from './validation';

export const getReturnOrderService = (id: string, requester: JwtPayload) => sequelize.transaction((t) => readReturnView(id, requester, t));

export const getReturnOrdersService = async (requester: JwtPayload, { status, company_id, search }: ReturnOrderListQuery, page: number, limit: number) => {
  const state = parseReturnStatus(status);
  return sequelize.transaction(async (t) => {
    const conditions: WhereOptions[] = [{ type: 'sales' }, await branchScope(requester, await resolveOwnerId(requester, t), company_id, t)];
    if (state) conditions.push({ status: state });
    if (search?.trim()) conditions.push(searchReturns(search.trim()));
    const { rows, count } = await findAllReturnOrders({ [Op.and]: conditions }, page, limit, t);
    return { rows: await withStock(rows, t), count };
  });
};
