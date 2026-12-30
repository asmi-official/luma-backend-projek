import type { Transaction } from 'sequelize';
import { NotFoundError } from '../../utils/app-error';
import type { JwtPayload } from '../../utils/jwt';
import { assertUuid } from '../../utils/quantity';
import { assertBranchAccess, resolveOwnerId } from '../access/service';
import { lockOwnPurchaseOrder } from '../purchase-orders/lock';
import { assertReturnStatus } from '../return-orders/agreement';
import type ReturnOrder from '../return-orders/model';
import type { ReturnOrderStatus } from '../return-orders/model';
import { findPurchaseReturn } from './repository';

const NOT_FOUND = 'Return tidak ditemukan';

export const readOwnReturn = async (id: string, requester: JwtPayload, t: Transaction): Promise<ReturnOrder> => {
  const owner_id = await resolveOwnerId(requester, t);
  const found = await findPurchaseReturn({ id: assertUuid(id, 'id', 'Return'), owner_id }, t);
  if (!found) throw new NotFoundError(NOT_FOUND);
  await assertBranchAccess(requester, found.company_id, t, NOT_FOUND);
  return found;
};

/** PO-nya dikunci seperti saat barang datang, lalu return-nya dibaca ulang karena bisa saja baru diselesaikan orang lain */
export const lockReturn = async (id: string, requester: JwtPayload, t: Transaction, ...allowed: ReturnOrderStatus[]) => {
  const order = await lockOwnPurchaseOrder((await readOwnReturn(id, requester, t)).purchase_order_id!, requester, t);
  const current = await readOwnReturn(id, requester, t);
  assertReturnStatus(current, ...allowed);
  return { order, current };
};
