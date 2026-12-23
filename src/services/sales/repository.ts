import { Transaction, WhereOptions, OrderItem, fn, col, literal, Op } from 'sequelize';
import sequelize from '../../databases';
import Sale, { SaleCreationAttributes } from './model';
import SaleItem, { SaleItemCreationAttributes } from '../sale-items/model';
import Company from '../company/model';

const includeRelations = [
  {
    model: SaleItem,
    as: 'items',
    attributes: ['id', 'sale_id', 'product_id', 'product_name', 'quantity', 'unit_price', 'subtotal'],
    separate: true,
  },
  {
    model: Company,
    as: 'company',
    attributes: ['id', 'company_name', 'company_code', 'company_cabang'],
    required: false,
  },
];

// pembayaran yang sama dikirim dua kali diproses bergantian, bukan bersamaan.
// kuncinya lepas sendiri saat transaksi selesai
export const lockSaleReference = async (client_reference: string, t: Transaction): Promise<void> => {
  await sequelize.query('SELECT pg_advisory_xact_lock(hashtextextended(:client_reference, 0))', {
    replacements: { client_reference },
    transaction: t,
  });
};

export const findSaleByReference = async (client_reference: string, owner_id: string, t?: Transaction) => {
  return Sale.findOne({ where: { client_reference, owner_id }, include: includeRelations, transaction: t });
};

export const findSaleById = async (id: string, t?: Transaction) => {
  return Sale.findByPk(id, { include: includeRelations, transaction: t });
};

export const createSale = async (
  sale: SaleCreationAttributes & { id: string },
  items: SaleItemCreationAttributes[],
  t: Transaction
) => {
  await Sale.create(sale, { transaction: t });
  await SaleItem.bulkCreate(items, { transaction: t });
};

// nomor transaksi, kasir, atau nama produk di dalamnya
export const buildSaleSearch = (keyword: string): WhereOptions => {
  const pattern = `%${keyword}%`;
  return {
    [Op.or]: [
      { sale_number: { [Op.iLike]: pattern } },
      { cashier_name: { [Op.iLike]: pattern } },
      {
        id: {
          [Op.in]: literal(`(SELECT sale_id FROM sale_items WHERE product_name ILIKE ${sequelize.escape(pattern)})`),
        },
      },
    ],
  };
};

export const findAllSales = async (
  where: WhereOptions,
  order: OrderItem[],
  page: number,
  limit: number,
  t?: Transaction
) => {
  return Sale.findAndCountAll({
    where,
    include: includeRelations,
    order: order.length ? order : [['created_at', 'DESC']],
    limit,
    offset: (page - 1) * limit,
    distinct: true,
    transaction: t,
  });
};

export const sumSales = async (where: WhereOptions, t?: Transaction): Promise<number> => {
  const [row] = (await Sale.findAll({
    where,
    attributes: [[fn('SUM', col('total')), 'total_sales']],
    raw: true,
    transaction: t,
  })) as unknown as { total_sales: string | null }[];

  return Number(row?.total_sales ?? 0);
};
