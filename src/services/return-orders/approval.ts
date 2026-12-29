import type { Transaction } from 'sequelize';
import { takeReturnedStock } from '../purchase-returns/stock';
import { lockPurchaseOrder } from '../purchase-orders/repository';
import { lockSalesOrder } from '../sales-orders/repository';
import type ReturnOrder from './model';
import type { ReturnOrderAttributes } from './model';
import { updateReturnOrder } from './repository';

export type Approval = Pick<ReturnOrderAttributes, 'approved_by' | 'updated_by'> & Partial<Pick<ReturnOrderAttributes, 'refund_account' | 'approval_proof_url' | 'approval_recorded_by'>>;

/** Rekening hanya perlu kalau uangnya ditransfer ke customer. Dari supplier, uangnya masuk ke rekening usaha sendiri */
export const needsAccount = ({ type, resolution }: Pick<ReturnOrder, 'type' | 'resolution'>): boolean => type === 'sales' && resolution === 'refund';

/** SO atau PO-nya dikunci lebih dulu, sama dengan semua langkah lain di return, supaya tidak saling menunggu */
export const lockReturnSource = async ({ sales_order_id, purchase_order_id }: ReturnOrder, t: Transaction): Promise<void> => {
  if (sales_order_id) await lockSalesOrder(sales_order_id, t);
  else await lockPurchaseOrder(purchase_order_id!, t);
};

/** Kedua pihak sudah setuju: isinya terkunci, dan barang yang kembali ke supplier baru keluar dari stok sekarang */
export const makeOfficial = async (current: ReturnOrder, approval: Approval, t: Transaction): Promise<void> => {
  if (current.type === 'purchase') await takeReturnedStock(current, approval.updated_by, t);
  await updateReturnOrder(current.id, { ...approval, status: 'open', approved_at: new Date() }, t);
};
