import { literal, Op, type Transaction, type WhereOptions } from 'sequelize';
import PurchaseOrder from '../purchase-orders/model';
import Purchase from '../purchases/model';
import ReturnOrder from '../return-orders/model';
import PurchasePayment, { type PurchasePaymentAttributes, type PurchasePaymentCreationAttributes } from './model';

export const createPurchasePayment = async (payment: PurchasePaymentCreationAttributes, t: Transaction) => PurchasePayment.create(payment, { transaction: t });

export const findPurchasePayment = async (where: WhereOptions, t?: Transaction) => PurchasePayment.findOne({ where, transaction: t });

/** Baris pembayarannya sendiri ikut dikunci, karena penutupan otomatis tidak mengunci PO-nya */
export const lockPurchasePayment = async (id: string, t: Transaction) => PurchasePayment.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE });

// uang PO yang dibatalkan sudah kembali, jadi supplier tidak perlu ditanya lagi
const UNANSWERED = {
  received_at: null,
  denied_at: null,
  cancelled_at: null,
  purchase_order_id: { [Op.notIn]: literal(`(SELECT id FROM purchase_orders WHERE status = 'cancelled')`) },
};

/** Ditandai dan dibaca dalam satu perintah, jadi jawaban supplier yang masuk bersamaan tidak tertimpa */
export const claimExpiredPayments = async (now: Date, t: Transaction): Promise<PurchasePayment[]> =>
  (await PurchasePayment.update({ received_at: now }, { where: { ...UNANSWERED, auto_confirm_at: { [Op.lte]: now } }, returning: true, transaction: t }))[1];

export const claimPaymentsToRemind = async (now: Date, dueBefore: Date): Promise<PurchasePayment[]> =>
  (await PurchasePayment.update({ reminded_at: now }, { where: { ...UNANSWERED, reminded_at: null, auto_confirm_at: { [Op.gt]: now, [Op.lte]: dueBefore } }, returning: true }))[1];

export const findOrdersOf = async (ids: string[], t: Transaction) =>
  PurchaseOrder.findAll({ where: { id: ids }, attributes: ['id', 'po_no', 'supplier_name', 'company_id', 'owner_id'], transaction: t });

export const updatePurchasePayment = async (id: string, data: Partial<PurchasePaymentAttributes>, t?: Transaction) =>
  PurchasePayment.update(data, { where: { id }, transaction: t });

/** Bukti yang baru juga tampil di Pengeluaran */
export const replaceExpenseProof = async (purchase_id: string, proof: { id: string; url: string }, updated_by: string, t: Transaction) =>
  Purchase.update({ attachment_id: proof.id, attachment_url: proof.url, updated_by }, { where: { id: purchase_id }, transaction: t });

/** Return yang uangnya masih ditunggu dari supplier */
export const hasOpenRefund = async (purchase_order_id: string, t: Transaction): Promise<boolean> =>
  (await ReturnOrder.findOne({
    where: { purchase_order_id, resolution: 'refund', status: { [Op.notIn]: ['done', 'cancelled'] } },
    attributes: ['id'],
    transaction: t,
  })) !== null;
