import { literal, Op, QueryTypes, type OrderItem, type Transaction, type WhereOptions } from 'sequelize';
import sequelize from '../../databases';
import Company from '../company/model';
import DeliveryOrderItem from '../delivery-order-items/model';
import DeliveryOrder from '../delivery-orders/model';
import { DELIVERY_ATTRIBUTES, DELIVERY_ITEM_ATTRIBUTES, deliveredSql, includeReturn } from '../delivery-orders/repository';
import ReturnOrderItem from '../return-order-items/model';
import ReturnOrder from '../return-orders/model';
import SalesOrderItem, { SALES_ORDER_ITEM_ORDER, type SalesOrderItemCreationAttributes } from '../sales-order-items/model';
import SalesOrderTransfer, { type SalesOrderTransferCreationAttributes } from '../sales-order-transfers/model';
import type { SalesOrderStage } from './types';
import SalesOrder, { type SalesOrderAttributes, type SalesOrderCreationAttributes } from './model';

// cabang yang sudah dihapus tetap tampil di pesanan lama
const includeRelations = [
  {
    model: SalesOrderItem,
    as: 'items',
    attributes: ['id', 'product_id', 'material_name', 'product_name', 'unit', 'pack_unit', 'pack_size', 'quantity', 'price', 'normal_price', 'is_bonus', 'lead_time_days'],
    separate: true,
    order: SALES_ORDER_ITEM_ORDER,
  },
  {
    model: DeliveryOrder,
    as: 'deliveries',
    attributes: DELIVERY_ATTRIBUTES,
    include: [{ model: DeliveryOrderItem, as: 'items', attributes: DELIVERY_ITEM_ATTRIBUTES }, includeReturn],
    separate: true,
    order: [['created_at', 'DESC']] as OrderItem[],
  },
  {
    model: ReturnOrder,
    as: 'returns',
    attributes: ['id', 'return_no', 'kind', 'status', 'resolution', 'refund_amount', 'offset_amount', 'finished_at', 'created_at'],
    include: [{ model: ReturnOrderItem, as: 'items', attributes: ['sales_order_item_id', 'quantity'] }],
    separate: true,
    order: [['created_at', 'DESC']] as OrderItem[],
  },
  {
    model: SalesOrderTransfer,
    as: 'transfers',
    attributes: ['id', 'sales_order_id', 'amount', 'proof_url', 'transaction_id', 'recorded_by', 'created_at'],
    separate: true,
    order: [['created_at', 'ASC']] as OrderItem[],
  },
  { model: Company, as: 'company', attributes: ['id', 'company_name'], paranoid: false },
];

export const bulkCreateSalesOrders = async (orders: (SalesOrderCreationAttributes & { id: string })[], items: SalesOrderItemCreationAttributes[], t: Transaction) => {
  await SalesOrder.bulkCreate(orders, { transaction: t });
  await SalesOrderItem.bulkCreate(items, { transaction: t });
};

export const findSalesOrders = async (where: WhereOptions, t?: Transaction) =>
  SalesOrder.findAll({ where, include: includeRelations, order: [['so_no', 'ASC']], transaction: t });

const HAS_PROOF: WhereOptions = { status: ['confirmed', 'paid', 'sent'], paid_at: null, written_off_at: null, transfer_proof_url: { [Op.ne]: null }, transfer_reject_reason: null };
// barangnya sudah diterima semua, tetapi masih ditagih
const UNPAID: WhereOptions = { paid_at: null, written_off_at: null };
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
    where: { [Op.or]: [{ status: 'paid' }, { status: 'sent', ...UNPAID }] },
    order: [
      // yang tinggal menunggu pelunasan tidak perlu disiapkan lagi
      literal(`("SalesOrder"."status" = 'sent') ASC`),
      literal(`"SalesOrder"."started_at" + make_interval(days => (
        SELECT COALESCE(MAX(i.lead_time_days), 0) FROM sales_order_items i WHERE i.sales_order_id = "SalesOrder"."id"
      )) ASC`),
      ['id', 'ASC'],
    ],
  },
  sent: { where: { status: 'sent' }, order: [['sent_at', 'DESC'], ['id', 'DESC']] },
  rejected: { where: { status: 'rejected' }, order: [['rejected_at', 'DESC'], ['id', 'DESC']] },
  cancelled: { where: { status: 'cancelled' }, order: [['cancelled_at', 'DESC'], ['id', 'DESC']] },
  history: {
    where: { [Op.or]: [{ status: ['rejected', 'cancelled'] }, { status: 'sent', [Op.not]: UNPAID }] },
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

export const findOrderItems = async (sales_order_id: string, t: Transaction) => SalesOrderItem.findAll({ where: { sales_order_id }, order: SALES_ORDER_ITEM_ORDER, transaction: t });

export const createTransfer = async (transfer: SalesOrderTransferCreationAttributes, t: Transaction) => SalesOrderTransfer.create(transfer, { transaction: t });

export const sumTransfers = async (sales_order_id: string, t: Transaction): Promise<number> =>
  Number((await SalesOrderTransfer.sum('amount', { where: { sales_order_id }, transaction: t })) ?? 0);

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

/** SO berjalan yang masih memuat satu produk */
export const findOpenOrderNo = async (product_id: string, t: Transaction): Promise<string | undefined> => {
  const order = await SalesOrder.findOne({
    where: { [Op.and]: [{ status: ['waiting', 'confirmed', 'paid'] }, literal(`EXISTS (SELECT 1 FROM sales_order_items i WHERE i.sales_order_id = "SalesOrder"."id" AND i.product_id = ${sequelize.escape(product_id)})`)] },
    attributes: ['so_no'],
    transaction: t,
  });
  return order?.so_no;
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

/**
 * Baris barang SO berjalan (`i`, dari `o`) dengan `rest` = yang belum terkirim dan tidak dikembalikan uangnya. SO tes dan DO pengganti
 * return di luar jumlah yang dipesan. Dipakai layar SO dan Dashboard, supaya hitungan stok kurangnya sama.
 */
export const OUTSTANDING_ITEMS = `
  SELECT i.sales_order_id, i.product_id, i.quantity - COALESCE(d.quantity, 0) - COALESCE(r.quantity, 0) AS rest
  FROM sales_order_items i
  JOIN sales_orders o ON o.id = i.sales_order_id AND o.status = 'paid' AND NOT o.is_test
  LEFT JOIN LATERAL (
    SELECT SUM(${deliveredSql('di')}) AS quantity
    FROM delivery_order_items di
    JOIN delivery_orders d ON d.id = di.delivery_order_id AND d.status <> 'cancelled' AND d.return_order_id IS NULL
    WHERE di.sales_order_item_id = i.id
  ) d ON true
  LEFT JOIN LATERAL (
    SELECT SUM(ri.quantity) AS quantity
    FROM return_order_items ri
    JOIN return_orders r ON r.id = ri.return_order_id AND r.kind = 'unfulfilled' AND r.status <> 'cancelled'
    WHERE ri.sales_order_item_id = i.id
  ) r ON true`;

/** Per produk: jumlah di semua SO berjalan yang belum terkirim */
export const sumOutstanding = async (product_ids: string[], t: Transaction): Promise<Map<string, number>> => {
  if (product_ids.length === 0) return new Map();
  const rows = await sequelize.query<{ product_id: string; quantity: number }>(
    `SELECT x.product_id, SUM(x.rest)::int AS quantity FROM (${OUTSTANDING_ITEMS} WHERE i.product_id IN (:product_ids)) x GROUP BY x.product_id`,
    { replacements: { product_ids }, type: QueryTypes.SELECT, transaction: t }
  );
  return new Map(rows.map(({ product_id, quantity }) => [product_id, quantity]));
};
