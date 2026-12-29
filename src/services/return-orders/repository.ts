import { fn, col, literal, Op, QueryTypes, type OrderItem, type Transaction, type WhereOptions } from 'sequelize';
import sequelize from '../../databases';
import Company from '../company/model';
import DeliveryOrderItem from '../delivery-order-items/model';
import DeliveryOrder from '../delivery-orders/model';
import { DELIVERY_ATTRIBUTES, DELIVERY_ITEM_ATTRIBUTES, deliveredSql } from '../delivery-orders/repository';
import ReturnOrderItem, { type ReturnOrderItemCreationAttributes } from '../return-order-items/model';
import SalesOrderItem from '../sales-order-items/model';
import SalesOrder from '../sales-orders/model';
import ReturnOrder, { type ReturnOrderAttributes, type ReturnOrderCreationAttributes } from './model';

const NEWEST: OrderItem[] = [['created_at', 'DESC'], ['id', 'DESC']];
const ITEM_ATTRIBUTES = ['id', 'product_id', 'product_name', 'unit', 'price'];

// cabang yang sudah dihapus tetap tampil di return lama
const includeRelations = [
  {
    model: ReturnOrderItem,
    as: 'items',
    attributes: ['id', 'sales_order_item_id', 'quantity', 'refund_amount'],
    include: [{ model: SalesOrderItem, as: 'sales_order_item', attributes: ITEM_ATTRIBUTES }],
    separate: true,
  },
  {
    model: DeliveryOrder,
    as: 'replacements',
    attributes: DELIVERY_ATTRIBUTES,
    include: [{ model: DeliveryOrderItem, as: 'items', attributes: DELIVERY_ITEM_ATTRIBUTES }],
    separate: true,
    order: NEWEST,
  },
  { model: DeliveryOrder, as: 'delivery_order', attributes: ['id', 'do_no', 'recipient_name', 'address'] },
  { model: SalesOrder, as: 'sales_order', attributes: ['id', 'so_no', 'buyer_name', 'contact_name', 'contact_phone'] },
  { model: Company, as: 'company', attributes: ['id', 'company_name'], paranoid: false },
];

export const createReturnOrder = async (data: ReturnOrderCreationAttributes, items: ReturnOrderItemCreationAttributes[], t: Transaction) => {
  await ReturnOrder.create(data, { transaction: t });
  await ReturnOrderItem.bulkCreate(items, { transaction: t });
};

export const updateReturnOrder = async (id: string, data: Partial<ReturnOrderAttributes>, t: Transaction) =>
  ReturnOrder.update(data, { where: { id }, transaction: t });

export const findReturnOrder = async (where: WhereOptions, t: Transaction) => ReturnOrder.findOne({ where, include: includeRelations, transaction: t });

export const findAllReturnOrders = async (where: WhereOptions, page: number, limit: number, t: Transaction) => {
  const [rows, count] = [
    await ReturnOrder.findAll({ where, include: includeRelations, order: NEWEST, limit, offset: (page - 1) * limit, transaction: t }),
    await ReturnOrder.count({ where, transaction: t }),
  ];
  return { rows, count };
};

const likePattern = (keyword: string) => sequelize.escape(`%${keyword.replace(/[\\%_]/g, '\\$&')}%`);

/** Nomor return, nomor DO, nomor SO, atau nama customer */
export const searchReturns = (keyword: string): WhereOptions => {
  const pattern = likePattern(keyword);
  return {
    [Op.or]: [
      literal(`"ReturnOrder"."return_no" ILIKE ${pattern}`),
      literal(`EXISTS (SELECT 1 FROM delivery_orders d WHERE d.id = "ReturnOrder"."delivery_order_id" AND d.do_no ILIKE ${pattern})`),
      literal(`EXISTS (SELECT 1 FROM sales_orders s WHERE s.id = "ReturnOrder"."sales_order_id" AND (s.so_no ILIKE ${pattern} OR s.buyer_name ILIKE ${pattern}))`),
    ],
  };
};

/** Jumlah yang sudah di-return per DO dan produk SO; return yang batal tidak dihitung */
export const sumReturned = async (delivery_ids: string[], t: Transaction): Promise<Map<string, number>> => {
  if (delivery_ids.length === 0) return new Map();
  const rows = await sequelize.query<{ delivery_order_id: string; sales_order_item_id: string; quantity: string }>(
    `SELECT r.delivery_order_id, i.sales_order_item_id, SUM(i.quantity) AS quantity
     FROM return_orders r JOIN return_order_items i ON i.return_order_id = r.id
     WHERE r.delivery_order_id IN (:delivery_ids) AND r.status <> 'cancelled' GROUP BY 1, 2`,
    { replacements: { delivery_ids }, type: QueryTypes.SELECT, transaction: t }
  );
  return new Map(rows.map((row) => [returnedKey(row.delivery_order_id, row.sales_order_item_id), Number(row.quantity)]));
};

export const returnedKey = (delivery_order_id: string, sales_order_item_id: string): string => `${delivery_order_id} ${sales_order_item_id}`;

const HAS_REST = `EXISTS (
  SELECT 1 FROM delivery_order_items i WHERE i.delivery_order_id = "DeliveryOrder"."id" AND ${deliveredSql('i')} > (
    SELECT COALESCE(SUM(ri.quantity), 0) FROM return_orders r JOIN return_order_items ri ON ri.return_order_id = r.id
    WHERE r.delivery_order_id = i.delivery_order_id AND ri.sales_order_item_id = i.sales_order_item_id AND r.status <> 'cancelled'
  )
)`;

/** DO yang sudah diterima dan barangnya belum semua di-return, yang terakhir diterima di atas */
export const findReturnableDeliveries = async (scope: WhereOptions, keyword: string | undefined, page: number, limit: number, t: Transaction) => {
  const conditions: WhereOptions[] = [
    scope,
    { status: 'received' },
    literal(HAS_REST),
    // uang SO yang batal sudah dikembalikan semua
    literal(`EXISTS (SELECT 1 FROM sales_orders s WHERE s.id = "DeliveryOrder"."sales_order_id" AND s.status IN ('paid', 'sent'))`),
  ];
  if (keyword) {
    const pattern = likePattern(keyword);
    conditions.push(
      literal(`("DeliveryOrder"."do_no" ILIKE ${pattern} OR EXISTS (
        SELECT 1 FROM sales_orders s WHERE s.id = "DeliveryOrder"."sales_order_id" AND (s.so_no ILIKE ${pattern} OR s.buyer_name ILIKE ${pattern})))`)
    );
  }
  const where = { [Op.and]: conditions };
  const [rows, count] = [
    await DeliveryOrder.findAll({
      where,
      attributes: ['id', 'do_no', 'received_at'],
      include: [
        {
          model: DeliveryOrderItem,
          as: 'items',
          attributes: ['sales_order_item_id', 'quantity', 'received_quantity'],
          include: [{ model: SalesOrderItem, as: 'sales_order_item', attributes: ITEM_ATTRIBUTES }],
          separate: true,
        },
        { model: SalesOrder, as: 'sales_order', attributes: ['id', 'so_no', 'buyer_name'] },
      ],
      order: [['received_at', 'DESC'], ['id', 'DESC']],
      limit,
      offset: (page - 1) * limit,
      transaction: t,
    }),
    await DeliveryOrder.count({ where, transaction: t }),
  ];
  return { rows, count };
};

export const saveRefundShares = async (shares: Map<string, number>, t: Transaction): Promise<void> => {
  await sequelize.query(
    `UPDATE return_order_items i SET refund_amount = s.amount
     FROM unnest(ARRAY[:ids]::uuid[], ARRAY[:amounts]::numeric[]) AS s (id, amount) WHERE i.id = s.id`,
    { replacements: { ids: [...shares.keys()], amounts: [...shares.values()] }, type: QueryTypes.UPDATE, transaction: t }
  );
};

/** Return yang membuat SO-nya tidak bisa di-refund penuh: masih berjalan, atau uangnya sudah kembali */
export const findBlockingReturn = async (sales_order_id: string, t: Transaction) =>
  ReturnOrder.findOne({
    where: { sales_order_id, [Op.or]: [{ status: 'open' }, { status: 'done', resolution: 'refund' }] },
    attributes: ['return_no', 'status'],
    order: [['status', 'DESC']],
    transaction: t,
  });

/** Uang yang dikembalikan lewat return, menurut tanggal kembalinya */
export const sumReturnRefunds = async (where: WhereOptions, t: Transaction): Promise<number> => {
  const row = (await ReturnOrder.findOne({
    where: { [Op.and]: [where, { type: 'sales', status: 'done', resolution: 'refund', is_test: false }] },
    attributes: [[fn('SUM', col('refund_amount')), 'total']],
    raw: true,
    transaction: t,
  })) as unknown as { total: string | null } | null;
  return Number(row?.total ?? 0);
};
