import { literal, Op, QueryTypes, type OrderItem, type Transaction, type WhereOptions } from 'sequelize';
import sequelize from '../../databases';
import Company from '../company/model';
import DeliveryOrderItem, { type DeliveryOrderItemCreationAttributes } from '../delivery-order-items/model';
import ReturnOrder from '../return-orders/model';
import SalesOrderItem, { SALES_ORDER_ITEM_ORDER } from '../sales-order-items/model';
import SalesOrder from '../sales-orders/model';
import DeliveryOrder, { type DeliveryOrderAttributes, type DeliveryOrderCreationAttributes } from './model';
import type { DeliveryStage } from './types';

/** Kolom DO untuk layar penjual */
export const DELIVERY_ATTRIBUTES = [
  'id', 'do_no', 'status', 'return_order_id', 'recipient_name', 'sender_name', 'address', 'courier', 'driver_phone', 'vehicle_no', 'shipping_paid_by',
  'shipping_cost', 'receipt_url', 'receipt_uploaded_at', 'receipt_reject_reason', 'original_returned_at', 'issued_by', 'received_by', 'cancelled_by',
  'cancel_reason', 'shortage_reason', 'received_at', 'cancelled_at', 'note_sent_at', 'created_at',
];

/** Kolom barang DO untuk layar penjual */
export const DELIVERY_ITEM_ATTRIBUTES = ['sales_order_item_id', 'quantity', 'stock_before', 'made_to_order', 'received_quantity', 'returned_quantity'];

// untuk nomor return di DO pengganti
export const includeReturn = { model: ReturnOrder, as: 'return_order', attributes: ['id', 'return_no'] };

const includeRelations = [{ model: DeliveryOrderItem, as: 'items' }, includeReturn];

export const createDeliveryOrder = async (delivery: DeliveryOrderCreationAttributes, items: DeliveryOrderItemCreationAttributes[], t: Transaction) => {
  await DeliveryOrder.create(delivery, { transaction: t });
  await DeliveryOrderItem.bulkCreate(items, { transaction: t });
};

export const findDeliveryOrders = async (sales_order_id: string, t?: Transaction) =>
  DeliveryOrder.findAll({ where: { sales_order_id }, include: includeRelations, order: [['created_at', 'DESC']], transaction: t });

/** Yang paling lama di jalan di atas; yang sudah selesai atau batal, yang terbaru di atas */
const STAGES: Record<DeliveryStage, { where: WhereOptions; order: OrderItem[] }> = {
  running: { where: { status: ['shipping', 'checking'] }, order: [['created_at', 'ASC'], ['id', 'ASC']] },
  checking: { where: { status: 'checking' }, order: [['receipt_uploaded_at', 'ASC'], ['id', 'ASC']] },
  received: { where: { status: 'received' }, order: [['received_at', 'DESC'], ['id', 'DESC']] },
  cancelled: { where: { status: 'cancelled' }, order: [['cancelled_at', 'DESC'], ['id', 'DESC']] },
};

/** Nomor DO, nomor SO, nama usaha, atau nama penerima */
const searchCondition = (keyword: string): WhereOptions => {
  const pattern = sequelize.escape(`%${keyword.replace(/[\\%_]/g, '\\$&')}%`);
  return literal(`("DeliveryOrder"."do_no" ILIKE ${pattern} OR "DeliveryOrder"."recipient_name" ILIKE ${pattern} OR EXISTS (
    SELECT 1 FROM sales_orders s WHERE s.id = "DeliveryOrder"."sales_order_id" AND (s.so_no ILIKE ${pattern} OR s.buyer_name ILIKE ${pattern})))`);
};

export const findAllDeliveryOrders = async (scope: WhereOptions, stage: DeliveryStage, keyword: string | undefined, page: number, limit: number, t: Transaction) => {
  const { where: state, order } = STAGES[stage];
  const where = { [Op.and]: [scope, state, ...(keyword ? [searchCondition(keyword)] : [])] };
  const rows = await DeliveryOrder.findAll({
    where,
    attributes: DELIVERY_ATTRIBUTES,
    include: [
      { model: DeliveryOrderItem, as: 'items', attributes: DELIVERY_ITEM_ATTRIBUTES, separate: true },
      {
        model: SalesOrder,
        as: 'sales_order',
        attributes: ['id', 'so_no', 'buyer_name'],
        include: [
          { model: SalesOrderItem, as: 'items', attributes: ['id', 'product_name', 'unit', 'pack_unit', 'pack_size', 'quantity'], separate: true, order: SALES_ORDER_ITEM_ORDER },
          // cabang yang sudah dihapus tetap tampil di DO lama
          { model: Company, as: 'company', attributes: ['id', 'company_name'], paranoid: false },
        ],
      },
    ],
    order,
    limit,
    offset: (page - 1) * limit,
    transaction: t,
  });
  return { rows, count: await DeliveryOrder.count({ where, transaction: t }) };
};

export const findDeliveryOrderByCheckCode = async (check_code: string) => DeliveryOrder.findOne({ where: { check_code }, include: includeRelations });

export const findDeliveryOrder = async (id: string, t?: Transaction) =>
  DeliveryOrder.findByPk(id, { include: includeRelations, transaction: t });

/**
 * Yang dihitung sudah terkirim: yang diterima customer, atau semuanya selama DO masih berjalan. Kekurangannya kembali
 * menjadi sisa yang belum dikirim.
 */
export const deliveredQuantity = ({ quantity, received_quantity }: Pick<DeliveryOrderItem, 'quantity' | 'received_quantity'>): number => received_quantity ?? quantity;

/** Sama dengan deliveredQuantity, untuk query. `alias` = delivery_order_items */
export const deliveredSql = (alias: string): string => `COALESCE(${alias}.received_quantity, ${alias}.quantity)`;

/** Jumlah per produk SO di DO yang dipilih. DO pengganti tidak ikut, karena barangnya di luar jumlah yang dipesan */
export const sumQuantities = (deliveries: DeliveryOrder[], counts: (delivery: DeliveryOrder) => boolean): Map<string, number> => {
  const totals = new Map<string, number>();
  for (const item of deliveries.filter((delivery) => !delivery.return_order_id && counts(delivery)).flatMap(({ items }) => items)) {
    totals.set(item.sales_order_item_id, (totals.get(item.sales_order_item_id) ?? 0) + deliveredQuantity(item));
  }
  return totals;
};

export const updateDeliveryOrder = async (id: string, data: Partial<DeliveryOrderAttributes>, t?: Transaction) =>
  DeliveryOrder.update(data, { where: { id }, transaction: t });

export const updateDeliveryItems = async (rows: { id: string; received_quantity: number; returned_quantity: number }[], t: Transaction): Promise<void> => {
  await sequelize.query(
    `UPDATE delivery_order_items i SET received_quantity = r.received, returned_quantity = r.returned
     FROM unnest(ARRAY[:ids]::uuid[], ARRAY[:received]::int[], ARRAY[:returned]::int[]) AS r (id, received, returned) WHERE i.id = r.id`,
    {
      replacements: { ids: rows.map(({ id }) => id), received: rows.map((row) => row.received_quantity), returned: rows.map((row) => row.returned_quantity) },
      type: QueryTypes.UPDATE,
      transaction: t,
    }
  );
};
