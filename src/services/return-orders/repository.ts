import { fn, col, literal, Op, QueryTypes, type OrderItem, type Transaction, type WhereOptions } from 'sequelize';
import sequelize from '../../databases';
import Company from '../company/model';
import DeliveryOrderItem from '../delivery-order-items/model';
import DeliveryOrder from '../delivery-orders/model';
import { DELIVERY_ATTRIBUTES, DELIVERY_ITEM_ATTRIBUTES, deliveredSql } from '../delivery-orders/repository';
import PurchaseOrderItem from '../purchase-order-items/model';
import PurchaseOrder from '../purchase-orders/model';
import ReturnOrderItem, { type ReturnOrderItemCreationAttributes } from '../return-order-items/model';
import SalesOrderItem, { SALES_ORDER_ITEM_ORDER } from '../sales-order-items/model';
import SalesOrder from '../sales-orders/model';
import ReturnOrder, { type ReturnOrderAttributes, type ReturnOrderCreationAttributes } from './model';

const NEWEST: OrderItem[] = [['created_at', 'DESC'], ['id', 'DESC']];
/** Isi QR tidak ikut ke layar; dibaca hanya untuk mencetak dokumennya */
export const withoutCode = { exclude: ['check_code'] };
const ITEM_ATTRIBUTES = ['id', 'product_id', 'material_name', 'product_name', 'unit', 'pack_unit', 'pack_size', 'price'];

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

/** Usulan baru mengganti semua jumlahnya */
export const replaceReturnItems = async (return_order_id: string, items: ReturnOrderItemCreationAttributes[], t: Transaction) => {
  await ReturnOrderItem.destroy({ where: { return_order_id }, transaction: t });
  await ReturnOrderItem.bulkCreate(items, { transaction: t });
};

export const updateReturnOrder = async (id: string, data: Partial<ReturnOrderAttributes>, t?: Transaction) =>
  ReturnOrder.update(data, { where: { id }, transaction: t });

export const findReturnOrder = async (where: WhereOptions, t: Transaction) => ReturnOrder.findOne({ where, attributes: withoutCode, include: includeRelations, transaction: t });

export const findAllReturnOrders = async (where: WhereOptions, page: number, limit: number, t: Transaction) => {
  const [rows, count] = [
    await ReturnOrder.findAll({ where, attributes: withoutCode, include: includeRelations, order: NEWEST, limit, offset: (page - 1) * limit, transaction: t }),
    await ReturnOrder.count({ where, transaction: t }),
  ];
  return { rows, count };
};

const likePattern = (keyword: string) => sequelize.escape(`%${keyword.replace(/[\\%_]/g, '\\$&')}%`);

/** Lengkap untuk dokumennya: kedua tipe, dengan alamat kedua pihak */
const DOCUMENT_RELATIONS = [
  {
    model: ReturnOrderItem,
    as: 'items',
    include: [
      { model: SalesOrderItem, as: 'sales_order_item', attributes: ITEM_ATTRIBUTES },
      { model: PurchaseOrderItem, as: 'purchase_order_item', attributes: ['id', 'name', 'unit', 'pack_unit', 'pack_size', 'price'] },
    ],
    separate: true,
  },
  { model: DeliveryOrder, as: 'delivery_order', attributes: ['id', 'do_no'] },
  { model: SalesOrder, as: 'sales_order', attributes: ['id', 'so_no', 'buyer_name', 'contact_name', 'contact_phone', 'address'] },
  { model: PurchaseOrder, as: 'purchase_order', attributes: ['id', 'po_no', 'supplier_name', 'supplier_contact', 'supplier_phone', 'supplier_address'] },
  { model: Company, as: 'company', attributes: ['id', 'company_name', 'address', 'phone'], paranoid: false },
];

export const findReturnForDocument = async (where: WhereOptions, t?: Transaction) => ReturnOrder.findOne({ where, include: DOCUMENT_RELATIONS, transaction: t });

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
        { model: SalesOrder, as: 'sales_order', attributes: ['id', 'so_no', 'buyer_name', 'total', 'discount_amount', 'balance_amount', 'note_amount'] },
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

/**
 * Jumlah per produk SO yang tidak jadi dikirim. Usulannya langsung menahan jumlah itu dari DO, supaya barang yang sedang
 * dirundingkan tidak ikut terkirim. `finished` = hanya yang uangnya sudah kembali.
 */
export const sumUnfulfilled = async (sales_order_ids: string[], t: Transaction, { finished = false } = {}): Promise<Map<string, number>> => {
  if (sales_order_ids.length === 0) return new Map();
  const rows = await sequelize.query<{ sales_order_item_id: string; quantity: string }>(
    `SELECT i.sales_order_item_id, SUM(i.quantity) AS quantity
     FROM return_orders r JOIN return_order_items i ON i.return_order_id = r.id
     WHERE r.sales_order_id IN (:sales_order_ids) AND r.kind = 'unfulfilled' AND r.status ${finished ? "= 'done'" : "<> 'cancelled'"} GROUP BY 1`,
    { replacements: { sales_order_ids }, type: QueryTypes.SELECT, transaction: t }
  );
  return new Map(rows.map(({ sales_order_item_id, quantity }) => [sales_order_item_id, Number(quantity)]));
};

// barang SO yang belum masuk DO dan belum masuk return
const HAS_UNSENT = `EXISTS (
  SELECT 1 FROM sales_order_items i WHERE i.sales_order_id = "SalesOrder"."id" AND i.quantity > COALESCE((
    SELECT SUM(${deliveredSql('di')}) FROM delivery_order_items di JOIN delivery_orders d ON d.id = di.delivery_order_id
    WHERE di.sales_order_item_id = i.id AND d.status <> 'cancelled' AND d.return_order_id IS NULL
  ), 0) + COALESCE((
    SELECT SUM(ri.quantity) FROM return_order_items ri JOIN return_orders r ON r.id = ri.return_order_id
    WHERE ri.sales_order_item_id = i.id AND r.kind = 'unfulfilled' AND r.status <> 'cancelled'
  ), 0)
)`;

/** SO berjalan yang masih punya barang belum dikirim, yang terakhir mulai dikerjakan di atas */
export const findUnsentOrders = async (scope: WhereOptions, { id, keyword }: { id?: string; keyword?: string }, page: number, limit: number, t: Transaction) => {
  const conditions: WhereOptions[] = [scope, { status: 'paid' }, literal(HAS_UNSENT)];
  if (id) conditions.push({ id });
  if (keyword) conditions.push(literal(`("SalesOrder"."so_no" ILIKE ${likePattern(keyword)} OR "SalesOrder"."buyer_name" ILIKE ${likePattern(keyword)})`));
  const where = { [Op.and]: conditions };
  const [rows, count] = [
    await SalesOrder.findAll({
      where,
      attributes: ['id', 'so_no', 'buyer_name', 'paid_at', 'started_at', 'total', 'discount_amount', 'balance_amount', 'note_amount'],
      include: [
        { model: SalesOrderItem, as: 'items', attributes: [...ITEM_ATTRIBUTES, 'quantity'], separate: true, order: SALES_ORDER_ITEM_ORDER },
        {
          model: DeliveryOrder,
          as: 'deliveries',
          attributes: ['id', 'status', 'return_order_id'],
          include: [{ model: DeliveryOrderItem, as: 'items', attributes: ['sales_order_item_id', 'quantity', 'received_quantity'] }],
          separate: true,
        },
      ],
      order: [['started_at', 'DESC'], ['id', 'DESC']],
      limit,
      offset: (page - 1) * limit,
      transaction: t,
    }),
    await SalesOrder.count({ where, transaction: t }),
  ];
  return { rows, count };
};

/** Return yang uangnya sudah kembali untuk satu SO, menurut tanggal kembalinya */
export const findRefundedReturns = async (sales_order_id: string, t: Transaction) =>
  ReturnOrder.findAll({
    where: { sales_order_id, status: 'done', resolution: 'refund' },
    attributes: ['id', 'return_no', 'refund_amount', 'refund_proof_url', 'finished_at'],
    include: [includeRelations[0]!],
    order: [['finished_at', 'ASC']],
    transaction: t,
  });

/** Uang yang dikembalikan lewat return, menurut tanggal kembalinya */
export const sumReturnRefunds = async (where: WhereOptions, t: Transaction): Promise<number> => {
  const row = (await ReturnOrder.findOne({
    where: { [Op.and]: [where, { type: 'sales', status: 'done', resolution: 'refund', is_test: false, counted_at: { [Op.ne]: null } }] },
    attributes: [[fn('SUM', col('refund_amount')), 'total']],
    raw: true,
    transaction: t,
  })) as unknown as { total: string | null } | null;
  return Number(row?.total ?? 0);
};
