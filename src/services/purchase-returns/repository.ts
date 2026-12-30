import { PAYABLE, REMAINING_PAYABLE } from '../purchase-orders/bill-sql';
import { literal, Op, QueryTypes, type OrderItem, type Transaction, type WhereOptions } from 'sequelize';
import sequelize from '../../databases';
import Company from '../company/model';
import PurchaseOrderItem from '../purchase-order-items/model';
import PurchaseOrder from '../purchase-orders/model';
import { receiptInclude } from '../purchase-orders/repository';
import ReturnOrderItem from '../return-order-items/model';
import ReturnOrder from '../return-orders/model';
import { withoutCode } from '../return-orders/repository';

const NEWEST: OrderItem[] = [['created_at', 'DESC'], ['id', 'DESC']];

// cabang yang sudah dihapus tetap tampil di return lama
const includeRelations = [
  {
    model: ReturnOrderItem,
    as: 'items',
    attributes: ['id', 'purchase_order_item_id', 'quantity'],
    include: [{ model: PurchaseOrderItem, as: 'purchase_order_item', attributes: ['id', 'name', 'unit', 'pack_unit', 'pack_size', 'price'] }],
    separate: true,
  },
  receiptInclude,
  { model: PurchaseOrder, as: 'purchase_order', attributes: ['id', 'po_no', 'supplier_name', 'supplier_contact', 'supplier_phone'] },
  { model: Company, as: 'company', attributes: ['id', 'company_name'], paranoid: false },
];

export const findPurchaseReturn = async (where: WhereOptions, t: Transaction) =>
  ReturnOrder.findOne({ where: { [Op.and]: [where, { type: 'purchase' }] }, attributes: withoutCode, include: includeRelations, transaction: t });

export const findAllPurchaseReturns = async (scope: WhereOptions, page: number, limit: number, t: Transaction) => {
  const where = { [Op.and]: [scope, { type: 'purchase' }] };
  const [rows, count] = [
    await ReturnOrder.findAll({ where, attributes: withoutCode, include: includeRelations, order: NEWEST, limit, offset: (page - 1) * limit, transaction: t }),
    await ReturnOrder.count({ where, transaction: t }),
  ];
  return { rows, count };
};

const likePattern = (keyword: string) => sequelize.escape(`%${keyword.replace(/[\\%_]/g, '\\$&')}%`);

/** Nomor return, nomor PO, atau nama supplier */
export const searchPurchaseReturns = (keyword: string): WhereOptions => {
  const pattern = likePattern(keyword);
  return {
    [Op.or]: [
      literal(`"ReturnOrder"."return_no" ILIKE ${pattern}`),
      literal(`EXISTS (SELECT 1 FROM purchase_orders o WHERE o.id = "ReturnOrder"."purchase_order_id" AND (o.po_no ILIKE ${pattern} OR o.supplier_name ILIKE ${pattern}))`),
    ],
  };
};

// yang ada di tangan = semua yang datang termasuk penggantinya, dikurangi return yang tidak batal
const REST = `
  COALESCE((SELECT SUM(ri.quantity) FROM purchase_receipt_items ri WHERE ri.purchase_order_item_id = i.id), 0)
  - COALESCE((SELECT SUM(b.quantity) FROM return_order_items b JOIN return_orders r ON r.id = b.return_order_id
              WHERE b.purchase_order_item_id = i.id AND r.status <> 'cancelled'), 0)`;

/** Jumlah tiap barang PO yang masih bisa dikembalikan */
export const findReturnableAmounts = async (order_ids: string[], t: Transaction): Promise<Map<string, number>> => {
  if (order_ids.length === 0) return new Map();
  const rows = await sequelize.query<{ id: string; rest: string }>(`SELECT i.id, ${REST} AS rest FROM purchase_order_items i WHERE i.purchase_order_id IN (:order_ids)`, {
    replacements: { order_ids },
    type: QueryTypes.SELECT,
    transaction: t,
  });
  return new Map(rows.map(({ id, rest }) => [id, Number(rest)]));
};

/** PO yang barangnya sudah datang dan belum semua dikembalikan */
export const findReturnableOrders = async (scope: WhereOptions, keyword: string | undefined, page: number, limit: number, t: Transaction) => {
  const conditions: WhereOptions[] = [
    scope,
    { status: ['partial', 'received'] },
    literal(`EXISTS (SELECT 1 FROM purchase_order_items i WHERE i.purchase_order_id = "PurchaseOrder"."id" AND ${REST} > 0)`),
  ];
  if (keyword) {
    const pattern = likePattern(keyword);
    conditions.push(literal(`("PurchaseOrder"."po_no" ILIKE ${pattern} OR "PurchaseOrder"."supplier_name" ILIKE ${pattern})`));
  }
  const where = { [Op.and]: conditions };
  const [rows, count] = [
    await PurchaseOrder.findAll({
      where,
      attributes: ['id', 'po_no', 'supplier_name', 'supplier_contact', 'paid_at', 'total', 'discount_amount', 'created_at'],
      include: [{ model: PurchaseOrderItem, as: 'items', attributes: ['id', 'purchase_order_id', 'name', 'unit', 'pack_unit', 'pack_size', 'price'], separate: true, order: [['name', 'ASC']] }],
      order: NEWEST,
      limit,
      offset: (page - 1) * limit,
      transaction: t,
    }),
    await PurchaseOrder.count({ where, transaction: t }),
  ];
  return { rows, count };
};

/** Sisa hutang tiap PO, untuk form Return: uangnya memotong ini dulu */
export const findRemainingPayables = async (ids: string[], t: Transaction): Promise<Map<string, number>> => {
  if (ids.length === 0) return new Map();
  const rows = await sequelize.query<{ id: string; remaining: string }>(`SELECT o.id, ${REMAINING_PAYABLE} AS remaining FROM purchase_orders o WHERE o.id IN (:ids) AND ${PAYABLE}`, {
    replacements: { ids },
    type: QueryTypes.SELECT,
    transaction: t,
  });
  return new Map(rows.map(({ id, remaining }) => [id, Number(remaining)]));
};
