import type { Transaction } from 'sequelize';
import DeliveryOrderItem, { type DeliveryOrderItemCreationAttributes } from '../delivery-order-items/model';
import ReturnOrder from '../return-orders/model';
import DeliveryOrder, { type DeliveryOrderAttributes, type DeliveryOrderCreationAttributes } from './model';

/** Kolom DO untuk layar penjual */
export const DELIVERY_ATTRIBUTES = [
  'id', 'do_no', 'status', 'return_order_id', 'recipient_name', 'sender_name', 'address', 'courier', 'driver_phone', 'vehicle_no', 'shipping_paid_by',
  'shipping_cost', 'receipt_url', 'receipt_uploaded_at', 'receipt_reject_reason', 'original_returned_at', 'issued_by', 'received_by', 'cancelled_by',
  'cancel_reason', 'received_at', 'cancelled_at', 'note_sent_at', 'created_at',
];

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

/** Jumlah per produk SO di DO yang dipilih. DO pengganti tidak ikut, karena barangnya di luar jumlah yang dipesan */
export const sumQuantities = (deliveries: DeliveryOrder[], counts: (delivery: DeliveryOrder) => boolean): Map<string, number> => {
  const totals = new Map<string, number>();
  for (const { sales_order_item_id, quantity } of deliveries.filter((delivery) => !delivery.return_order_id && counts(delivery)).flatMap(({ items }) => items)) {
    totals.set(sales_order_item_id, (totals.get(sales_order_item_id) ?? 0) + quantity);
  }
  return totals;
};

export const updateDeliveryOrder = async (id: string, data: Partial<DeliveryOrderAttributes>, t?: Transaction) =>
  DeliveryOrder.update(data, { where: { id }, transaction: t });
