import { Op, QueryTypes, type Transaction, type WhereOptions } from 'sequelize';
import sequelize from '../../databases';
import SalesOrderItem from '../sales-order-items/model';
import SalesOrder from '../sales-orders/model';
import TradePromo from '../trade-promos/model';
import TradePromoUsage, { type TradePromoUsageCreationAttributes } from './model';

export const createUsage = async (usage: TradePromoUsageCreationAttributes, t: Transaction) => TradePromoUsage.create(usage, { transaction: t });

export const createUsages = async (usages: TradePromoUsageCreationAttributes[], t: Transaction) => TradePromoUsage.bulkCreate(usages, { transaction: t });

const ORDER = {
  model: SalesOrder,
  as: 'sales_order',
  attributes: ['id', 'so_no', 'buyer_name', 'status', 'created_at', 'sent_at', 'paid_at', 'written_off_at', 'transfer_proof_url', 'transfer_reject_reason'],
  include: [{ model: SalesOrderItem, as: 'items', attributes: ['id', 'product_id', 'product_name', 'unit', 'quantity', 'price', 'normal_price', 'is_bonus'] }],
};

export const setHeldUntil = async (sales_order_id: string, held_until: Date | null, t: Transaction) =>
  TradePromoUsage.update({ held_until }, { where: { sales_order_id }, transaction: t });

/** Pemakaian lengkap dengan SO-nya, yang terbaru di atas */
export const findUsages = async (where: WhereOptions, t?: Transaction) => TradePromoUsage.findAll({ where, include: [ORDER], order: [['created_at', 'DESC'], ['id', 'DESC']], transaction: t });

/** Promo di satu SO, untuk layar Sales Order penjual */
export const findOrderUsages = async (sales_order_ids: string[], t?: Transaction) =>
  TradePromoUsage.findAll({
    where: { sales_order_id: { [Op.in]: sales_order_ids } },
    include: [{ model: TradePromo, as: 'promo', attributes: ['id', 'promo_no', 'name', 'form', 'funded_by', 'supplier_name'] }],
    transaction: t,
  });

export type ReturnedGoods = { refunded: Map<string, number>; pending: Set<string> };

/** refunded = jumlah per baris SO yang uangnya kembali; pending = SO yang return-nya belum selesai. Barang yang diganti tetap dihitung terjual */
export const findReturnedGoods = async (sales_order_ids: string[], t?: Transaction): Promise<ReturnedGoods> => {
  if (sales_order_ids.length === 0) return { refunded: new Map(), pending: new Set() };
  const rows = await sequelize.query<{ sales_order_id: string; item_id: string; quantity: string; is_pending: boolean }>(
    `SELECT r.sales_order_id, i.sales_order_item_id AS item_id, SUM(i.quantity) FILTER (WHERE r.resolution = 'refund') AS quantity, bool_or(r.status <> 'done') AS is_pending
     FROM return_orders r JOIN return_order_items i ON i.return_order_id = r.id
     WHERE r.sales_order_id IN (:sales_order_ids) AND r.status <> 'cancelled' GROUP BY 1, 2`,
    { replacements: { sales_order_ids }, type: QueryTypes.SELECT, transaction: t }
  );
  return {
    refunded: new Map(rows.map(({ item_id, quantity }) => [item_id, Number(quantity ?? 0)])),
    pending: new Set(rows.filter(({ is_pending }) => is_pending).map(({ sales_order_id }) => sales_order_id)),
  };
};

export type ClaimedUsage = { id: string; amount: number; quantity: number };

export const attachUsages = async (debit_note_id: string, claims: ClaimedUsage[], t: Transaction): Promise<void> => {
  await sequelize.query(
    `UPDATE trade_promo_usages u SET debit_note_id = :debit_note_id, claimed_amount = c.amount, claimed_quantity = c.quantity
     FROM unnest(ARRAY[:ids]::uuid[], ARRAY[:amounts]::numeric[], ARRAY[:quantities]::int[]) AS c (id, amount, quantity) WHERE u.id = c.id`,
    { replacements: { debit_note_id, ids: claims.map(({ id }) => id), amounts: claims.map(({ amount }) => amount), quantities: claims.map(({ quantity }) => quantity) }, type: QueryTypes.UPDATE, transaction: t }
  );
};

/** SO-nya bisa diklaim lagi di debit note lain */
export const releaseUsages = async (debit_note_id: string, t: Transaction) =>
  TradePromoUsage.update({ debit_note_id: null, claimed_amount: null, claimed_quantity: null }, { where: { debit_note_id }, transaction: t });
