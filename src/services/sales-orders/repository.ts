import { literal, Op, QueryTypes, type OrderItem, type Transaction, type WhereOptions } from 'sequelize';
import sequelize from '../../databases';
import Company from '../company/model';
import SalesOrderItem, { type SalesOrderItemCreationAttributes } from '../sales-order-items/model';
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
  { model: Company, as: 'company', attributes: ['id', 'company_name'], paranoid: false },
];

export const bulkCreateSalesOrders = async (orders: (SalesOrderCreationAttributes & { id: string })[], items: SalesOrderItemCreationAttributes[], t: Transaction) => {
  await SalesOrder.bulkCreate(orders, { transaction: t });
  await SalesOrderItem.bulkCreate(items, { transaction: t });
};

export const findSalesOrders = async (where: WhereOptions, t?: Transaction) =>
  SalesOrder.findAll({ where, include: includeRelations, order: [['so_no', 'ASC']], transaction: t });

export const findAllSalesOrders = async (where: WhereOptions, page: number, limit: number, t?: Transaction) => {
  const [rows, count] = [
    await SalesOrder.findAll({
      where,
      include: includeRelations,
      order: [['created_at', 'DESC'], ['id', 'DESC']],
      limit,
      offset: (page - 1) * limit,
      transaction: t,
    }),
    await SalesOrder.count({ where, transaction: t }),
  ];
  return { rows, count };
};

export const lockSalesOrder = async (id: string, t: Transaction) => SalesOrder.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE });

export const updateSalesOrder = async (id: string, data: Partial<SalesOrderAttributes>, t: Transaction) =>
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
     JOIN companies c ON c.owner_id = o.owner_id AND c.company_cabang = false AND c.deleted_at IS NULL
     ORDER BY o.last_ordered_at DESC`,
    { replacements: { buyer_id }, type: QueryTypes.SELECT }
  );
