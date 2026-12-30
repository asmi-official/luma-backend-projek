import { QueryTypes, type Transaction } from 'sequelize';
import sequelize from '../../databases';
import { PAYABLE, REMAINING_PAYABLE } from '../purchase-orders/bill-sql';
import DebitNotePayment, { type DebitNotePaymentAttributes, type DebitNotePaymentCreationAttributes } from './model';

export const createRepayment = async (payment: DebitNotePaymentCreationAttributes, t: Transaction) => DebitNotePayment.create(payment, { transaction: t });

export const updateRepayment = async (id: string, data: Partial<DebitNotePaymentAttributes>, t: Transaction) => DebitNotePayment.update(data, { where: { id }, transaction: t });

export type SupplierPayable = { id: string; po_no: string; remaining: number };

/**
 * PO dari supplier yang sama di cabang yang sama, yang masih ada hutangnya untuk dipotong. Terlama dulu. Hanya yang barangnya
 * sudah selesai diterima: PO yang masih berjalan bisa batal, dan potongannya akan ikut hilang.
 */
export const findSupplierPayables = async ({ supplier_id, company_id }: { supplier_id: string; company_id: string }, t?: Transaction): Promise<SupplierPayable[]> => {
  const rows = await sequelize.query<Omit<SupplierPayable, 'remaining'> & { remaining: string }>(
    `SELECT o.id, o.po_no, ${REMAINING_PAYABLE} AS remaining FROM purchase_orders o
     WHERE o.supplier_id = :supplier_id AND o.company_id = :company_id AND o.status = 'received' AND ${PAYABLE} AND ${REMAINING_PAYABLE} > 0 ORDER BY o.created_at LIMIT 100`,
    { replacements: { supplier_id, company_id }, type: QueryTypes.SELECT, transaction: t }
  );
  return rows.map((row) => ({ ...row, remaining: Number(row.remaining) }));
};
