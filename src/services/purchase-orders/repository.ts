import { literal, Op, type OrderItem, type Transaction, type WhereOptions } from 'sequelize';
import sequelize from '../../databases';
import { sharesInclude } from '../bonus-shares/repository';
import Company from '../company/model';
import PurchaseOrderItem, { type PurchaseOrderItemCreationAttributes } from '../purchase-order-items/model';
import PurchaseReceiptItem, { type PurchaseReceiptItemCreationAttributes } from '../purchase-receipt-items/model';
import PurchaseReceipt, { type PurchaseReceiptCreationAttributes } from '../purchase-receipts/model';
import PurchasePayment from '../purchase-payments/model';
import Purchase from '../purchases/model';
import PurchaseOrder, { type PurchaseOrderAttributes, type PurchaseOrderCreationAttributes } from './model';
import type { PurchaseOrderStage } from './validation';

const NEWEST: OrderItem[] = [['created_at', 'DESC'], ['id', 'DESC']];

const RECEIPT_ITEM_ATTRIBUTES = ['purchase_order_item_id', 'quantity', 'rejected_quantity', 'reject_reason', 'bonus_quantity', 'excess_quantity', 'inventory_id'];

export const receiptInclude = {
  model: PurchaseReceipt,
  as: 'receipts',
  attributes: ['id', 'purchase_order_id', 'return_order_id', 'photo_url', 'reject_photo_url', 'received_by', 'recorded_by', 'created_at'],
  include: [{ model: PurchaseReceiptItem, as: 'items', attributes: RECEIPT_ITEM_ATTRIBUTES }],
  separate: true,
  order: [['created_at', 'ASC'], ['id', 'ASC']] as OrderItem[],
};

// cabang yang sudah dihapus tetap tampil di PO lama
const includeRelations = [
  { model: PurchaseOrderItem, as: 'items', separate: true, order: [['is_bonus', 'ASC'], ['name', 'ASC'], ['id', 'ASC']] as OrderItem[] },
  receiptInclude,
  {
    model: Purchase,
    as: 'expenses',
    attributes: ['id', 'purchase_order_id', 'purchase_number', 'purchase_date', 'total_amount', 'note', 'attachment_url'],
    separate: true,
    order: [['created_at', 'ASC']] as OrderItem[],
  },
  sharesInclude,
  { model: PurchasePayment, as: 'payments', separate: true, order: [['created_at', 'ASC']] as OrderItem[] },
  { model: Company, as: 'company', attributes: ['id', 'company_name', 'address', 'phone'], paranoid: false },
];

export const createPurchaseOrder = async (order: PurchaseOrderCreationAttributes, items: PurchaseOrderItemCreationAttributes[], t: Transaction) => {
  await PurchaseOrder.create(order, { transaction: t });
  await PurchaseOrderItem.bulkCreate(items, { transaction: t });
};

export const findPurchaseOrder = async (where: WhereOptions, t?: Transaction) => PurchaseOrder.findOne({ where, include: includeRelations, transaction: t });

export const lockPurchaseOrder = async (id: string, t: Transaction) => PurchaseOrder.findByPk(id, { attributes: ['id'], transaction: t, lock: t.LOCK.UPDATE });

export const updatePurchaseOrder = async (id: string, data: Partial<PurchaseOrderAttributes>, t?: Transaction) =>
  PurchaseOrder.update(data, { where: { id }, transaction: t });

export const createReceipt = async (receipt: PurchaseReceiptCreationAttributes, items: PurchaseReceiptItemCreationAttributes[], t: Transaction) => {
  await PurchaseReceipt.create(receipt, { transaction: t });
  await PurchaseReceiptItem.bulkCreate(items, { transaction: t });
};

export const supplierHasOrder = async (supplier_id: string, t: Transaction): Promise<boolean> =>
  (await PurchaseOrder.findOne({ where: { supplier_id }, attributes: ['id'], transaction: t })) !== null;

// tidak ada uang yang masih dicek supplier atau yang ia bilang belum masuk. Bukti yang tidak pernah terkirim tidak menahan PO-nya
const IS_MONEY_SETTLED = literal(
  `NOT EXISTS (SELECT 1 FROM purchase_payments x WHERE x.purchase_order_id = "PurchaseOrder"."id"
     AND x.received_at IS NULL AND x.cancelled_at IS NULL AND (x.sent_at IS NOT NULL OR x.denied_at IS NOT NULL))`
);

// selesai = barangnya lengkap, sudah dibayar, dan uangnya sudah dipastikan supplier
const DONE: WhereOptions = {
  [Op.or]: [{ status: 'cancelled' }, { [Op.and]: [{ status: 'received', paid_at: { [Op.ne]: null } }, IS_MONEY_SETTLED] }],
};

const STAGES: Record<PurchaseOrderStage, { where: WhereOptions; order: OrderItem[] }> = {
  // yang paling dekat tanggal dibutuhkannya di atas
  running: { where: { [Op.not]: DONE }, order: [['needed_date', 'ASC'], ...NEWEST] },
  history: { where: DONE, order: NEWEST },
};

export const findAllPurchaseOrders = async (scope: WhereOptions, stage: PurchaseOrderStage | undefined, page: number, limit: number, t: Transaction) => {
  const { where: state, order } = stage ? STAGES[stage] : { where: {}, order: NEWEST };
  const where = { [Op.and]: [scope, state] };
  const [rows, count] = [
    await PurchaseOrder.findAll({ where, include: includeRelations, order, limit, offset: (page - 1) * limit, transaction: t }),
    await PurchaseOrder.count({ where, transaction: t }),
  ];
  return { rows, count };
};

/** Nomor PO, nama supplier, atau nama barang */
export const searchOrders = (keyword: string): WhereOptions => {
  const pattern = sequelize.escape(`%${keyword.replace(/[\\%_]/g, '\\$&')}%`);
  return {
    [Op.or]: [
      literal(`"PurchaseOrder"."po_no" ILIKE ${pattern}`),
      literal(`"PurchaseOrder"."supplier_name" ILIKE ${pattern}`),
      literal(`EXISTS (SELECT 1 FROM purchase_order_items i WHERE i.purchase_order_id = "PurchaseOrder"."id" AND i.name ILIKE ${pattern})`),
    ],
  };
};
