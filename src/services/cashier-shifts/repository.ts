import { QueryTypes, Transaction, WhereOptions } from 'sequelize';
import sequelize from '../../databases';
import Company from '../company/model';
import User from '../users/model';
import CashierShift, { CashierShiftAttributes, CashierShiftCreationAttributes } from './model';

// kasir dan cabang yang sudah dihapus tetap tampil di riwayat
const includeRelations = [
  { model: User, as: 'cashier', attributes: ['id', 'full_name'], paranoid: false },
  { model: User, as: 'closer', attributes: ['id', 'full_name'], paranoid: false },
  { model: Company, as: 'company', attributes: ['id', 'company_name'], paranoid: false },
];

export interface ShiftSales {
  shift_id: string;
  /** Uang tunai yang masuk ke laci, termasuk dari transaksi yang kemudian dibatalkan */
  cash_sales: number;
  /** Uang tunai yang dikeluarkan dari laci untuk transaksi yang dibatalkan */
  cash_refunds: number;
  /** Lewat Midtrans dan masih lunas; tidak pernah masuk laci */
  non_cash_sales: number;
  /** Transaksi yang masih lunas */
  transaction_count: number;
}

export const createShift = async (data: CashierShiftCreationAttributes, t: Transaction) => CashierShift.create(data, { transaction: t });

export const updateShift = async (id: string, data: Partial<CashierShiftAttributes>, t: Transaction) =>
  CashierShift.update(data, { where: { id }, transaction: t });

export const findShiftById = async (id: string, t: Transaction) =>
  CashierShift.findByPk(id, { include: includeRelations, transaction: t });

export const findOpenShift = async (company_id: string, user_id: string, t: Transaction) =>
  CashierShift.findOne({ where: { company_id, user_id, closed_at: null }, include: includeRelations, transaction: t });

export const lockShift = async (id: string, t: Transaction) => CashierShift.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE });

/** Menahan shift supaya tidak ditutup selagi transaksinya dicatat; beberapa penjualan tetap bisa berbarengan */
export const holdShift = async (id: string, t: Transaction) => CashierShift.findByPk(id, { transaction: t, lock: t.LOCK.SHARE });

export const findShifts = async (where: WhereOptions, page: number, limit: number, t: Transaction) => {
  const rows = await CashierShift.findAll({
    where,
    include: includeRelations,
    order: [['opened_at', 'DESC'], ['id', 'DESC']],
    limit,
    offset: (page - 1) * limit,
    transaction: t,
  });
  return { rows, count: await CashierShift.count({ where, transaction: t }) };
};

/**
 * Laci yang mengeluarkan uang saat transaksi dibatalkan: shift asal transaksinya kalau masih buka, lalu shift orang yang
 * membatalkan, lalu shift yang terakhir dibuka di cabang itu. null kalau tidak ada kasir yang buka.
 */
export const holdRefundShift = async (company_id: string, shift_id: string | null, user_id: string, t: Transaction): Promise<string | null> => {
  const [shift] = await sequelize.query<{ id: string }>(
    `SELECT id FROM cashier_shifts
     WHERE company_id = :company_id AND closed_at IS NULL
     ORDER BY (id = CAST(:shift_id AS uuid)) DESC NULLS LAST, (user_id = :user_id) DESC, opened_at DESC
     LIMIT 1 FOR SHARE`,
    { replacements: { company_id, shift_id, user_id }, type: QueryTypes.SELECT, transaction: t }
  );
  return shift?.id ?? null;
};

export const sumShiftSales = async (shift_ids: string[], cash_method_ids: string[], t: Transaction): Promise<ShiftSales[]> => {
  if (shift_ids.length === 0) return [];
  const rows = await sequelize.query<Record<keyof ShiftSales, string>>(
    `WITH sales AS (
       SELECT id, shift_id, refund_shift_id, status, total, payment_method_id IN (:cash_method_ids) AS is_cash
       FROM transactions
       WHERE (shift_id IN (:shift_ids) OR refund_shift_id IN (:shift_ids)) AND status IN ('paid', 'refunded') AND NOT is_test
     )
     SELECT s.id AS shift_id,
       COALESCE(SUM(t.total) FILTER (WHERE t.is_cash AND t.shift_id = s.id), 0) AS cash_sales,
       COALESCE(SUM(t.total) FILTER (WHERE t.is_cash AND t.refund_shift_id = s.id), 0) AS cash_refunds,
       COALESCE(SUM(t.total) FILTER (WHERE NOT t.is_cash AND t.shift_id = s.id AND t.status = 'paid'), 0) AS non_cash_sales,
       COUNT(t.id) FILTER (WHERE t.shift_id = s.id AND t.status = 'paid') AS transaction_count
     FROM cashier_shifts s LEFT JOIN sales t ON s.id IN (t.shift_id, t.refund_shift_id)
     WHERE s.id IN (:shift_ids)
     GROUP BY s.id`,
    // IN () kosong tidak sah di SQL; null berarti tidak ada yang tunai
    { replacements: { shift_ids, cash_method_ids: cash_method_ids.length > 0 ? cash_method_ids : [null] }, type: QueryTypes.SELECT, transaction: t }
  );
  return rows.map((row) => ({
    shift_id: row.shift_id,
    cash_sales: Number(row.cash_sales),
    cash_refunds: Number(row.cash_refunds),
    non_cash_sales: Number(row.non_cash_sales),
    transaction_count: Number(row.transaction_count),
  }));
};
