import { literal, Op, QueryTypes, type OrderItem, type Transaction, type WhereOptions } from 'sequelize';
import sequelize from '../../databases';
import Company from '../company/model';
import DeliveryOrderItem from '../delivery-order-items/model';
import DeliveryOrder from '../delivery-orders/model';
import { DELIVERY_ATTRIBUTES, includeReturn } from '../delivery-orders/repository';
import ReturnOrderItem from '../return-order-items/model';
import ReturnOrder from '../return-orders/model';
import SalesOrderItem, { type SalesOrderItemCreationAttributes } from '../sales-order-items/model';
import type { SalesOrderStage } from './types';
import SalesOrder, { type SalesOrderAttributes, type SalesOrderCreationAttributes } from './model';

// cabang yang sudah dihapus tetap tampil di pesanan lama
const includeRelations = [
  {
    model: SalesOrderItem,
    as: 'items',
    attributes: ['id', 'product_id', 'product_name', 'unit', 'quantity', 'price', 'lead_time_days'],
    separate: true,
    order: [['product_name', 'ASC']] as OrderItem[],
  },
  {
    model: DeliveryOrder,
    as: 'deliveries',
    attributes: DELIVERY_ATTRIBUTES,
    include: [{ model: DeliveryOrderItem, as: 'items', attributes: ['sales_order_item_id', 'quantity', 'stock_before', 'made_to_order'] }, includeReturn],
    separate: true,
    order: [['created_at', 'DESC']] as OrderItem[],
  },
  {
    model: ReturnOrder,
    as: 'returns',
    attributes: ['id', 'return_no', 'kind', 'status', 'resolution', 'refund_amount', 'finished_at', 'created_at'],
    include: [{ model: ReturnOrderItem, as: 'items', attributes: ['sales_order_item_id', 'quantity'] }],
    separate: true,
    order: [['created_at', 'DESC']] as OrderItem[],
  },
  { model: Company, as: 'company', attributes: ['id', 'company_name'], paranoid: false },
];

export const bulkCreateSalesOrders = async (orders: (SalesOrderCreationAttributes & { id: string })[], items: SalesOrderItemCreationAttributes[], t: Transaction) => {
  await SalesOrder.bulkCreate(orders, { transaction: t });
  await SalesOrderItem.bulkCreate(items, { transaction: t });
};

export const findSalesOrders = async (where: WhereOptions, t?: Transaction) =>
  SalesOrder.findAll({ where, include: includeRelations, order: [['so_no', 'ASC']], transaction: t });

const HAS_PROOF: WhereOptions = { status: 'confirmed', transfer_proof_url: { [Op.ne]: null }, transfer_reject_reason: null };
const NEWEST: OrderItem[] = [['created_at', 'DESC'], ['id', 'DESC']];

/** Tahap di layar Sales Order, dengan yang paling perlu dikerjakan di atas */
const STAGES: Record<SalesOrderStage, { where: WhereOptions; order: OrderItem[] }> = {
  waiting: { where: { status: 'waiting' }, order: NEWEST },
  confirmed: {
    where: { status: 'confirmed' },
    order: [[literal('("SalesOrder"."transfer_proof_url" IS NOT NULL AND "SalesOrder"."transfer_reject_reason" IS NULL)'), 'DESC'], ...NEWEST],
  },
  checking: { where: HAS_PROOF, order: [['transfer_proof_at', 'ASC'], ['id', 'ASC']] },
  // yang harus siap paling dulu; sama dengan hitungan "Harus siap" di layarnya
  paid: {
    where: { status: 'paid' },
    order: [
      literal(`"SalesOrder"."paid_at" + make_interval(days => (
        SELECT COALESCE(MAX(i.lead_time_days), 0) FROM sales_order_items i WHERE i.sales_order_id = "SalesOrder"."id"
      )) ASC`),
      ['id', 'ASC'],
    ],
  },
  sent: { where: { status: 'sent' }, order: [['sent_at', 'DESC'], ['id', 'DESC']] },
  rejected: { where: { status: 'rejected' }, order: [['rejected_at', 'DESC'], ['id', 'DESC']] },
  cancelled: { where: { status: 'cancelled' }, order: [['cancelled_at', 'DESC'], ['id', 'DESC']] },
  history: {
    where: { status: ['sent', 'rejected', 'cancelled'] },
    order: [literal('COALESCE("SalesOrder"."cancelled_at", "SalesOrder"."sent_at", "SalesOrder"."rejected_at") DESC'), ['id', 'DESC']],
  },
};

export const findAllSalesOrders = async (scope: WhereOptions, stage: SalesOrderStage | undefined, page: number, limit: number, t?: Transaction) => {
  const { where: state, order } = stage ? STAGES[stage] : { where: {}, order: NEWEST };
  const where = { [Op.and]: [scope, state] };
  const [rows, count] = [
    await SalesOrder.findAll({ where, include: includeRelations, order, limit, offset: (page - 1) * limit, transaction: t }),
    await SalesOrder.count({ where, transaction: t }),
  ];
  return { rows, count };
};

export const lockSalesOrder = async (id: string, t: Transaction) => SalesOrder.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE });

export const updateSalesOrder = async (id: string, data: Partial<SalesOrderAttributes>, t?: Transaction) =>
  SalesOrder.update(data, { where: { id }, transaction: t });

/** Nomor SO, nomor PO pembeli, nama usaha, nama penerima, atau nama produk */
export const searchCondition = (keyword: string): WhereOptions => {
  const pattern = sequelize.escape(`%${keyword.replace(/[\\%_]/g, '\\$&')}%`);
  return {
    [Op.or]: [
      ...['so_no', 'customer_po_no', 'buyer_name', 'contact_name'].map((column) => literal(`"SalesOrder"."${column}" ILIKE ${pattern}`)),
      literal(`EXISTS (SELECT 1 FROM sales_order_items i WHERE i.sales_order_id = "SalesOrder"."id" AND i.product_name ILIKE ${pattern})`),
    ],
  };
};

export type BuyerSupplier = { shop_id: string; name: string; order_count: number; last_ordered_at: Date };

/** Usaha yang pernah dipesan pembeli, yang terakhir dipesan paling atas */
export const findBuyerSuppliers = async (buyer_id: string): Promise<BuyerSupplier[]> =>
  sequelize.query(
    `SELECT c.id AS shop_id, c.company_name AS name, o.order_count, o.last_ordered_at
     FROM (
       SELECT owner_id, COUNT(*)::int AS order_count, MAX(created_at) AS last_ordered_at
       FROM sales_orders WHERE buyer_id = :buyer_id GROUP BY owner_id
     ) o
     JOIN companies c ON c.owner_id = o.owner_id AND c.company_cabang = false AND c.company_type = 'branch' AND c.deleted_at IS NULL
     ORDER BY o.last_ordered_at DESC`,
    { replacements: { buyer_id }, type: QueryTypes.SELECT }
  );

/** Per produk: jumlah di semua SO lunas yang belum masuk DO dan tidak dikembalikan uangnya. DO pengganti return di luar jumlah yang dipesan */
export const sumOutstanding = async (product_ids: string[], t: Transaction): Promise<Map<string, number>> => {
  if (product_ids.length === 0) return new Map();
  const rows = await sequelize.query<{ product_id: string; quantity: number }>(
    `SELECT i.product_id, SUM(i.quantity - COALESCE(d.quantity, 0) - COALESCE(r.quantity, 0))::int AS quantity
     FROM sales_order_items i
     JOIN sales_orders o ON o.id = i.sales_order_id AND o.status = 'paid'
     LEFT JOIN LATERAL (
       SELECT SUM(di.quantity) AS quantity
       FROM delivery_order_items di
       JOIN delivery_orders d ON d.id = di.delivery_order_id AND d.status <> 'cancelled' AND d.return_order_id IS NULL
       WHERE di.sales_order_item_id = i.id
     ) d ON true
     LEFT JOIN LATERAL (
       SELECT SUM(ri.quantity) AS quantity
       FROM return_order_items ri
       JOIN return_orders r ON r.id = ri.return_order_id AND r.kind = 'unfulfilled' AND r.status <> 'cancelled'
       WHERE ri.sales_order_item_id = i.id
     ) r ON true
     WHERE i.product_id IN (:product_ids)
     GROUP BY i.product_id`,
    { replacements: { product_ids }, type: QueryTypes.SELECT, transaction: t }
  );
  return new Map(rows.map(({ product_id, quantity }) => [product_id, quantity]));
};
