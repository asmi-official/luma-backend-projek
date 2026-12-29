import { QueryTypes, type Transaction } from 'sequelize';
import sequelize from '../../databases';
import DeliveryOrderItem, { type DeliveryOrderItemCreationAttributes } from '../delivery-order-items/model';
import ReturnOrder from '../return-orders/model';
import DeliveryOrder, { type DeliveryOrderAttributes, type DeliveryOrderCreationAttributes } from './model';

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
