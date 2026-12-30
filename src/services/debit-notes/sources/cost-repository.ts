import { Op, QueryTypes, type Transaction } from 'sequelize';
import sequelize from '../../../databases';
import DebitNote from '../model';

export const isExpenseClaimed = async (expense_id: string, except: string, t: Transaction): Promise<boolean> =>
  (await DebitNote.findOne({ where: { expense_id, status: { [Op.ne]: 'cancelled' }, id: { [Op.ne]: except } }, attributes: ['id'], transaction: t })) !== null;

/** Yang sudah ditagih per PO dari satu kesepakatan biaya */
export const findClaimedCosts = async (supplier_agreement_id: string, order_ids: string[], t: Transaction, except: string | null = null): Promise<Map<string, number>> => {
  if (order_ids.length === 0) return new Map();
  const rows = await sequelize.query<{ id: string; amount: string }>(
    `SELECT purchase_order_id AS id, SUM(amount) AS amount FROM debit_notes
     WHERE supplier_agreement_id = :supplier_agreement_id AND purchase_order_id IN (:order_ids) AND status <> 'cancelled' AND id IS DISTINCT FROM CAST(:except AS uuid) GROUP BY 1`,
    { replacements: { supplier_agreement_id, order_ids, except }, type: QueryTypes.SELECT, transaction: t }
  );
  return new Map(rows.map(({ id, amount }) => [id, Number(amount)]));
};

const MAX_ROWS = 100;

export type CostOrder = { id: string; po_no: string; supplier_id: string; supplier_name: string; ordered_on: string };
export type CostExpense = { id: string; purchase_number: string; purchase_date: string; name: string; total_amount: number; attachment_url: string | null };

/** PO terbaru yang biayanya bisa ditagih, dan Pengeluaran yang belum pernah ditagih */
export const findCostChoices = async (company_id: string, supplier_id: string | null, except: string | null, t: Transaction): Promise<{ orders: CostOrder[]; expenses: CostExpense[] }> => {
  const options = { replacements: { company_id, supplier_id, except }, type: QueryTypes.SELECT, transaction: t } as const;
  const orders = await sequelize.query<CostOrder>(
    `SELECT id, po_no, supplier_id, supplier_name, (created_at AT TIME ZONE 'Asia/Jakarta')::date::text AS ordered_on FROM purchase_orders
     WHERE company_id = :company_id AND status <> 'cancelled' AND (CAST(:supplier_id AS uuid) IS NULL OR supplier_id = CAST(:supplier_id AS uuid)) ORDER BY created_at DESC LIMIT ${MAX_ROWS}`,
    options
  );
  const expenses = await sequelize.query<Omit<CostExpense, 'total_amount'> & { total_amount: string }>(
    `SELECT p.id, p.purchase_number, p.purchase_date::text, p.total_amount, p.attachment_url,
       COALESCE((SELECT string_agg(i.item_name, ', ' ORDER BY i.created_at) FROM purchase_items i WHERE i.purchase_id = p.id AND i.deleted_at IS NULL), p.note, p.purchase_number) AS name
     FROM purchases p
     WHERE p.company_id = :company_id AND p.deleted_at IS NULL AND p.status = 'Selesai' AND p.total_amount >= 1 AND p.purchase_order_id IS NULL AND p.debit_note_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM debit_notes n WHERE n.expense_id = p.id AND n.status <> 'cancelled' AND n.id IS DISTINCT FROM CAST(:except AS uuid))
     ORDER BY p.purchase_date DESC, p.created_at DESC LIMIT ${MAX_ROWS}`,
    options
  );
  return { orders, expenses: expenses.map((row) => ({ ...row, total_amount: Number(row.total_amount) })) };
};
