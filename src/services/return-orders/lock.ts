import type { Transaction } from 'sequelize';
import { NotFoundError } from '../../utils/app-error';
import type { JwtPayload } from '../../utils/jwt';
import { assertUuid } from '../../utils/quantity';
import { assertBranchAccess, resolveOwnerId } from '../access/service';
import { lockOwnOrder } from '../delivery-orders/lock';
import { uploadDocumentService } from '../documents/service';
import { readGoodsStocks } from '../sales-orders/goods-stock';
import { assertReturnStatus } from './agreement';
import type ReturnOrder from './model';
import type { ReturnOrderStatus } from './model';
import { findReturnOrder } from './repository';

const NOT_FOUND = 'Return tidak ditemukan';

export const readOwnReturn = async (id: string, requester: JwtPayload, t: Transaction): Promise<ReturnOrder> => {
  const owner_id = await resolveOwnerId(requester, t);
  const found = await findReturnOrder({ id: assertUuid(id, 'id', 'Return'), owner_id, type: 'sales' }, t);
  if (!found) throw new NotFoundError(NOT_FOUND);
  await assertBranchAccess(requester, found.company_id, t, NOT_FOUND);
  return found;
};

/** Untuk layar return: stok sekarang di setiap barangnya, supaya terlihat apakah penggantinya bisa dikirim */
export const withStock = async (returns: ReturnOrder[], t: Transaction) => {
  const stockOf = await readGoodsStocks(returns.map(({ company_id, items }) => ({ company_id, items: items.map(({ sales_order_item }) => sales_order_item) })), t);
  return returns.map((row) => ({
    ...(row.toJSON() as unknown as ReturnOrder),
    items: row.items.map((item) => ({ ...item.toJSON(), ...stockOf(item.sales_order_item) })),
  }));
};

export const readReturnView = async (id: string, requester: JwtPayload, t: Transaction) => (await withStock([await readOwnReturn(id, requester, t)], t))[0]!;

/** SO-nya dikunci seperti di DO, lalu return-nya dibaca ulang karena bisa saja baru diselesaikan orang lain */
export const lockReturn = async (id: string, requester: JwtPayload, t: Transaction, ...allowed: ReturnOrderStatus[]) => {
  const locked = await lockOwnOrder((await readOwnReturn(id, requester, t)).sales_order_id!, requester, t);
  const current = await readOwnReturn(id, requester, t);
  assertReturnStatus(current, ...allowed);
  return { locked, current, sentDeliveries: current.replacements.filter(({ status }) => status !== 'cancelled') };
};

const FILE_REF_TYPE = 'FILE_RETURN_ORDER';

export const saveReturnFile = async (file: Express.Multer.File, ref_id: string, { user_id, email }: JwtPayload, t: Transaction): Promise<string> =>
  (await uploadDocumentService(file, { user_id, created_by: email, updated_by: email, ref_id, ref_type: FILE_REF_TYPE }, t)).file_url;
