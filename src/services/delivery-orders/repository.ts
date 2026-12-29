import type { Transaction } from 'sequelize';
import DeliveryOrderItem, { type DeliveryOrderItemCreationAttributes } from '../delivery-order-items/model';
import DeliveryOrder, { type DeliveryOrderAttributes, type DeliveryOrderCreationAttributes } from './model';

export const createDeliveryOrder = async (delivery: DeliveryOrderCreationAttributes, items: DeliveryOrderItemCreationAttributes[], t: Transaction) => {
  await DeliveryOrder.create(delivery, { transaction: t });
  await DeliveryOrderItem.bulkCreate(items, { transaction: t });
};

export const findDeliveryOrders = async (sales_order_id: string, t?: Transaction) =>
  DeliveryOrder.findAll({ where: { sales_order_id }, include: [{ model: DeliveryOrderItem, as: 'items' }], order: [['created_at', 'DESC']], transaction: t });

export const updateDeliveryOrder = async (id: string, data: Partial<DeliveryOrderAttributes>, t: Transaction) =>
  DeliveryOrder.update(data, { where: { id }, transaction: t });
