import type { Transaction } from 'sequelize';
import { NotFoundError } from '../../utils/app-error';
import type { JwtPayload } from '../../utils/jwt';
import { assertUuid } from '../../utils/quantity';
import { assertBranchAccess, resolveOwnerId } from '../access/service';
import { uploadDocumentService } from '../documents/service';
import type PurchaseOrder from './model';
import { findPurchaseOrder, lockPurchaseOrder } from './repository';

const NOT_FOUND = 'Purchase Order tidak ditemukan';

export const readOwnPurchaseOrder = async (id: string, requester: JwtPayload, t: Transaction): Promise<PurchaseOrder> => {
  const owner_id = await resolveOwnerId(requester, t);
  const order = await findPurchaseOrder({ id: assertUuid(id, 'id', 'Purchase Order'), owner_id }, t);
  if (!order) throw new NotFoundError(NOT_FOUND);
  await assertBranchAccess(requester, order.company_id, t, NOT_FOUND);
  return order;
};

/** Dikunci lalu dibaca ulang, supaya dua orang yang mencatat bersamaan tidak menerima atau membayar dua kali */
export const lockOwnPurchaseOrder = async (id: string, requester: JwtPayload, t: Transaction): Promise<PurchaseOrder> => {
  await readOwnPurchaseOrder(id, requester, t);
  await lockPurchaseOrder(id, t);
  return readOwnPurchaseOrder(id, requester, t);
};

export const saveOrderFile = async (file: Express.Multer.File, ref_id: string, ref_type: string, { user_id, email }: JwtPayload, t: Transaction) => {
  const { id, file_url } = await uploadDocumentService(file, { user_id, created_by: email, updated_by: email, ref_id, ref_type }, t);
  return { id, url: file_url };
};
