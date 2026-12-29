import type { Transaction } from 'sequelize';
import DeliveryOrderItem, { type DeliveryOrderItemCreationAttributes } from '../delivery-order-items/model';
import DeliveryOrder, { type DeliveryOrderAttributes, type DeliveryOrderCreationAttributes } from './model';

export const createDeliveryOrder = async (delivery: DeliveryOrderCreationAttributes, items: DeliveryOrderItemCreationAttributes[], t: Transaction) => {
  await DeliveryOrder.create(delivery, { transaction: t });
  await DeliveryOrderItem.bulkCreate(items, { transaction: t });
};

export const findDeliveryOrders = async (sales_order_id: string, t?: Transaction) =>
  DeliveryOrder.findAll({ where: { sales_order_id }, include: [{ model: DeliveryOrderItem, as: 'items' }], order: [['created_at', 'DESC']], transaction: t });

export const findDeliveryOrder = async (id: string, t?: Transaction) =>
  DeliveryOrder.findByPk(id, { include: [{ model: DeliveryOrderItem, as: 'items' }], transaction: t });

/** Jumlah per produk SO di DO yang dipilih */
export const sumQuantities = (deliveries: DeliveryOrder[], counts: (delivery: DeliveryOrder) => boolean): Map<string, number> => {
  const totals = new Map<string, number>();
  for (const { sales_order_item_id, quantity } of deliveries.filter(counts).flatMap(({ items }) => items)) {
    totals.set(sales_order_item_id, (totals.get(sales_order_item_id) ?? 0) + quantity);
  }
  return totals;
};

export const updateDeliveryOrder = async (id: string, data: Partial<DeliveryOrderAttributes>, t: Transaction) =>
  DeliveryOrder.update(data, { where: { id }, transaction: t });
