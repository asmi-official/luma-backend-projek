import { Op, OrderItem, QueryTypes, Transaction, WhereOptions, col, fn, literal } from 'sequelize';
import sequelize from '../../databases';
import SalesTransaction, { TransactionAttributes, TransactionCreationAttributes, TransactionStatus } from './model';
import TransactionItem, { TransactionItemCreationAttributes } from '../transaction-items/model';
import FlexParam from '../flex-params/model';
import Company from '../company/model';
import User from '../users/model';
import Product from '../products/model';
import type { CustomerOrderState } from './types';
import { isSold } from './sold-sql';
import type { ReducedProduct } from './stock';

// kasir, cabang, dan metode yang sudah dihapus tetap tampil di riwayat
const includeRelations = [
  {
    model: TransactionItem,
    as: 'items',
    attributes: ['id', 'product_id', 'product_name', 'quantity', 'normal_price', 'price', 'promo_id', 'made_to_order'],
    separate: true,
    order: [['product_name', 'ASC']] as OrderItem[],
  },
  { model: FlexParam, as: 'source', attributes: ['id', 'value_param', 'description'], paranoid: false },
  { model: FlexParam, as: 'payment_method', attributes: ['id', 'value_param'], paranoid: false },
  { model: Company, as: 'company', attributes: ['id', 'company_name'], paranoid: false },
  { model: User, as: 'cashier', attributes: ['id', 'full_name'], paranoid: false },
  { model: User, as: 'refunder', attributes: ['id', 'full_name'], paranoid: false },
];

export const createTransaction = async (
  data: TransactionCreationAttributes,
  items: Omit<TransactionItemCreationAttributes, 'transaction_id' | 'owner_id'>[],
  t: Transaction
) => {
  const transaction = await SalesTransaction.create(data, { transaction: t });
  await TransactionItem.bulkCreate(
    items.map((item) => ({ ...item, transaction_id: transaction.id, owner_id: data.owner_id })),
    { transaction: t }
  );
  return transaction;
};

export const findAllTransactions = async (
  where: WhereOptions,
  order: OrderItem[],
  page: number,
  limit: number,
  t: Transaction
) => {
  const [rows, count] = [
    await SalesTransaction.findAll({
      where,
      include: includeRelations,
      order: order.length ? order : [['created_at', 'DESC'], ['id', 'DESC']],
      limit,
      offset: (page - 1) * limit,
      transaction: t,
    }),
    await SalesTransaction.count({ where, transaction: t }),
  ];
  return { rows, count };
};

const CUSTOMER_ORDER_STATES: Record<CustomerOrderState, { where: WhereOptions; order: OrderItem[] }> = {
  // antrean menurut jam lunas, karena sebelum lunas pesanannya belum boleh dibuat
  open: { where: { status: 'paid', delivered_at: null }, order: [['paid_at', 'ASC'], ['created_at', 'ASC'], ['id', 'ASC']] },
  done: {
    where: { [Op.or]: [{ status: 'refunded' }, { status: 'paid', delivered_at: { [Op.ne]: null } }] },
    order: [[fn('COALESCE', col('SalesTransaction.delivered_at'), col('SalesTransaction.refunded_at')), 'DESC'], ['id', 'DESC']],
  },
};

/** Pesanan dari menu QR menurut keadaannya */
export const findCustomerOrders = async (state: CustomerOrderState, scope: WhereOptions[], page: number, limit: number, t: Transaction) => {
  const { where, order } = CUSTOMER_ORDER_STATES[state];
  return findAllTransactions({ [Op.and]: [{ customer_phone: { [Op.ne]: null }, sales_order_id: null }, where, ...scope] }, order, page, limit, t);
};

/** Transaksi tes tetap ada di daftar, tetapi tidak dihitung */
export const summarizeTransactions = async (where: WhereOptions, t: Transaction) => {
  const rows = (await SalesTransaction.findAll({
    where: { [Op.and]: [where, { is_test: false }] },
    attributes: ['status', [fn('COUNT', col('id')), 'count'], [fn('SUM', literal(`CASE WHEN ${isSold()} THEN total ELSE 0 END`)), 'total']],
    group: ['status'],
    raw: true,
    transaction: t,
  })) as unknown as { status: TransactionStatus; count: string; total: string }[];

  const of = (status: TransactionStatus) => rows.find((row) => row.status === status);
  return {
    total_sales: Number(of('paid')?.total ?? 0) + Number(of('refunded')?.total ?? 0),
    count_paid: Number(of('paid')?.count ?? 0),
    count_pending: Number(of('pending')?.count ?? 0),
    count_cancelled: Number(of('cancelled')?.count ?? 0),
    count_refunded: Number(of('refunded')?.count ?? 0),
  };
};

/** Kondisi pencarian: nomor transaksi, nama produk, nama kasir, atau nama dan nomor pelanggan */
export const searchCondition = (keyword: string): WhereOptions => {
  const pattern = sequelize.escape(`%${keyword.replace(/[\\%_]/g, '\\$&')}%`);
  return {
    [Op.or]: [
      literal(`"SalesTransaction"."transaction_no" ILIKE ${pattern}`),
      literal(`"SalesTransaction"."customer_name" ILIKE ${pattern}`),
      literal(`"SalesTransaction"."customer_phone" ILIKE ${pattern}`),
      literal(`EXISTS (SELECT 1 FROM transaction_items i WHERE i.transaction_id = "SalesTransaction"."id" AND i.product_name ILIKE ${pattern})`),
      literal(`EXISTS (SELECT 1 FROM users u WHERE u.id = "SalesTransaction"."user_id" AND u.full_name ILIKE ${pattern})`),
    ],
  };
};

export const findTransactionById = async (id: string, t?: Transaction) =>
  SalesTransaction.findByPk(id, { include: includeRelations, transaction: t });

export const lockTransaction = async (id: string, t: Transaction) =>
  SalesTransaction.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE });

export const updateTransaction = async (id: string, data: Partial<TransactionAttributes>, t: Transaction) =>
  SalesTransaction.update(data, { where: { id }, transaction: t });

export const recordInvoice = async (id: string, data: Pick<TransactionAttributes, 'invoice_sent_at' | 'invoice_error'>) =>
  SalesTransaction.update(data, { where: { id } });

export const markPendingTransaction = async (id: string, status_note: string) =>
  SalesTransaction.update({ status_note }, { where: { id, status: 'pending' } });

const PENDING_ATTRIBUTES = ['id', 'transaction_no', 'owner_id', 'is_test'];

/** Pembayaran Sales Order yang masih ditunggu uangnya */
export const findPendingOrderPayments = async (sales_order_id: string) =>
  SalesTransaction.findAll({ where: { sales_order_id, status: 'pending' }, attributes: PENDING_ATTRIBUTES });

/** Yang terakhir di antara status itu, lengkap dengan metodenya */
export const findOrderPayment = async (sales_order_id: string, status: TransactionStatus[]) =>
  SalesTransaction.findOne({ where: { sales_order_id, status }, include: includeRelations, order: [['created_at', 'DESC']] });

export const findPaidOrderPayment = async (sales_order_id: string, t: Transaction) =>
  SalesTransaction.findOne({ where: { sales_order_id, status: 'paid' }, attributes: ['id', 'transaction_no', 'total', 'is_test', 'company_id', 'owner_id'], transaction: t });

/** Salah satu bagian SO dibayar lewat Midtrans Sandbox, jadi penjualannya juga tes */
export const hasTestInstalment = async (sales_order_id: string, t: Transaction): Promise<boolean> =>
  (await SalesTransaction.count({ where: { sales_order_id, status: 'partial', is_test: true }, transaction: t })) > 0;

export const countOrderPayments = async (sales_order_id: string, t: Transaction) =>
  SalesTransaction.count({ where: { sales_order_id, status: 'paid' }, transaction: t });

export const findPendingTransaction = async (id: string) =>
  SalesTransaction.findOne({ where: { id, status: 'pending' }, attributes: PENDING_ATTRIBUTES });

/** Yang masih menunggu pembayaran, terbaru dulu */
export const findPendingTransactions = async (from: Date, until: Date, limit: number) =>
  SalesTransaction.findAll({
    where: { status: 'pending', created_at: { [Op.between]: [from, until] } },
    attributes: PENDING_ATTRIBUTES,
    order: [['created_at', 'DESC']],
    limit,
  });

/** Dikunci dengan urutan yang sama, supaya dua transaksi yang berbarengan tidak saling menunggu */
export const lockProducts = async (ids: string[], company_id: string, t: Transaction) =>
  Product.findAll({ where: { id: ids, company_id }, order: [['id', 'ASC']], lock: t.LOCK.UPDATE, transaction: t });

/** Mengurangi stok semua produk di satu transaksi, selain yang dibuat saat dipesan. Yang stoknya kurang menjadi 0 dan `is_short`-nya true */
export const reduceProductStock = async (transaction_id: string, updated_by: string, t: Transaction): Promise<ReducedProduct[]> =>
  sequelize.query(
    `WITH sold AS (
       SELECT i.product_id, i.product_name, i.quantity, p.stock
       FROM transaction_items i JOIN products p ON p.id = i.product_id
       WHERE i.transaction_id = :transaction_id AND NOT i.made_to_order
       ORDER BY p.id
       FOR UPDATE OF p
     ), reduced AS (
       UPDATE products p
       SET stock = GREATEST(0, sold.stock - sold.quantity), updated_by = :updated_by, updated_at = now()
       FROM sold WHERE p.id = sold.product_id
     )
     SELECT product_id, product_name, stock AS stock_before, GREATEST(0, stock - quantity) AS stock_after, stock < quantity AS is_short
     FROM sold ORDER BY product_name`,
    { replacements: { transaction_id, updated_by }, type: QueryTypes.SELECT, transaction: t }
  );

/** Mengembalikan stok semua produk dari transaksi yang dibatalkan */
export const returnProductStock = async (transaction_id: string, updated_by: string, t: Transaction): Promise<void> => {
  await sequelize.query(
    `WITH returned AS (
       SELECT i.product_id, i.quantity
       FROM transaction_items i JOIN products p ON p.id = i.product_id
       WHERE i.transaction_id = :transaction_id AND NOT i.made_to_order
       ORDER BY p.id
       FOR UPDATE OF p
     )
     UPDATE products p
     SET stock = p.stock + returned.quantity, updated_by = :updated_by, updated_at = now()
     FROM returned WHERE p.id = returned.product_id`,
    { replacements: { transaction_id, updated_by }, type: QueryTypes.UPDATE, transaction: t }
  );
};

/** Modal sesungguhnya dari bahan yang terpakai, hanya untuk produk yang modalnya otomatis */
export const updateItemCosts = async (transaction_id: string, costs: Map<string, number>, t: Transaction): Promise<void> => {
  if (costs.size === 0) return;
  await sequelize.query(
    `UPDATE transaction_items i SET cost_price = c.cost
     FROM unnest(ARRAY[:ids]::uuid[], ARRAY[:costs]::numeric[]) AS c (id, cost)
     WHERE i.transaction_id = :transaction_id AND i.product_id = c.id`,
    { replacements: { transaction_id, ids: [...costs.keys()], costs: [...costs.values()] }, type: QueryTypes.UPDATE, transaction: t }
  );
};

/** Selalu produk: barang gratis SO tidak pernah dibuat saat dipesan */
export const findMadeItems = async (transaction_id: string, t: Transaction) =>
  (await TransactionItem.findAll({ where: { transaction_id, made_to_order: true }, order: [['product_name', 'ASC']], transaction: t })) as (TransactionItem & { product_id: string })[];
