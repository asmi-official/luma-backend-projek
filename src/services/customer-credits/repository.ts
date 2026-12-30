import { QueryTypes, type Transaction } from 'sequelize';
import sequelize from '../../databases';
import { CREDIT_USED, ON_CREDIT, OPEN_BILL, REMAINING } from './bill-sql';
import CustomerCredit, { type CustomerCreditAttributes } from './model';

export const findCustomerCredit = async (owner_id: string, phone: string, t: Transaction, { lock = false } = {}) =>
  CustomerCredit.findOne({ where: { owner_id, phone }, transaction: t, ...(lock && { lock: t.LOCK.UPDATE }) });

export const saveCustomerCredit = async (credit: Omit<CustomerCreditAttributes, 'id'>, t: Transaction): Promise<void> => {
  const found = await findCustomerCredit(credit.owner_id, credit.phone, t, { lock: true });
  await (found ? found.update(credit, { transaction: t }) : CustomerCredit.create(credit, { transaction: t }));
};

/** Hutang berjalan satu customer di semua cabang */
export const sumCreditUsed = async (owner_id: string, phone: string, except_id: string | null, t: Transaction): Promise<number> => {
  const [row] = await sequelize.query<{ used: string }>(
    `SELECT COALESCE(SUM(${CREDIT_USED}), 0) AS used FROM sales_orders o
     WHERE o.owner_id = :owner_id AND o.contact_phone = :phone AND ${ON_CREDIT} AND o.id IS DISTINCT FROM CAST(:except_id AS uuid)`,
    { replacements: { owner_id, phone, except_id }, type: QueryTypes.SELECT, transaction: t }
  );
  return Number(row!.used);
};

export type OverdueBill = { id: string; phone: string; so_no: string; due_date: string; remaining: number };

/** Tagihan yang sudah lewat jatuh tempo, yang paling lama telat dulu */
export const findOverdueBills = async (owner_id: string, phones: string[], today: string, t: Transaction): Promise<OverdueBill[]> => {
  if (phones.length === 0) return [];
  const rows = await sequelize.query<Omit<OverdueBill, 'remaining'> & { remaining: string }>(
    `SELECT o.id, o.contact_phone AS phone, o.so_no, to_char(o.due_date, 'YYYY-MM-DD') AS due_date, ${REMAINING} AS remaining
     FROM sales_orders o
     WHERE o.owner_id = :owner_id AND o.contact_phone IN (:phones) AND ${ON_CREDIT} AND o.due_date < CAST(:today AS date)
     ORDER BY o.due_date, o.id`,
    { replacements: { owner_id, phones, today }, type: QueryTypes.SELECT, transaction: t }
  );
  return rows.map((row) => ({ ...row, remaining: Number(row.remaining) }));
};

/** Sisa tagihan tiap SO, untuk form Return: uangnya memotong ini dulu. Yang sudah lunas tidak ikut */
export const findRemainingBills = async (ids: string[], t: Transaction): Promise<Map<string, number>> => {
  if (ids.length === 0) return new Map();
  const rows = await sequelize.query<{ id: string; remaining: string }>(`SELECT o.id, ${REMAINING} AS remaining FROM sales_orders o WHERE o.id IN (:ids) AND ${OPEN_BILL}`, {
    replacements: { ids },
    type: QueryTypes.SELECT,
    transaction: t,
  });
  return new Map(rows.map(({ id, remaining }) => [id, Number(remaining)]));
};
