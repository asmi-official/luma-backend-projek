import { fn, col, literal, Op, type OrderItem, type Transaction, type WhereOptions } from 'sequelize';
import sequelize from '../../databases';
import Company from '../company/model';
import MaterialUse from '../material-uses/model';
import Product from '../products/model';
import Production, { type ProductionAttributes, type ProductionCreationAttributes } from './model';

// produk dan cabang yang sudah dihapus tetap tampil di produksi lama
const includeRelations = [
  { model: MaterialUse, as: 'materials', attributes: ['production_id', 'name', 'unit', 'quantity', 'unit_cost'], separate: true, order: [['name', 'ASC']] as OrderItem[] },
  { model: Product, as: 'product', attributes: ['id', 'stock'], paranoid: false },
  { model: Company, as: 'company', attributes: ['id', 'company_name'], paranoid: false },
];

export const createProduction = async (production: ProductionCreationAttributes, t: Transaction) => Production.create(production, { transaction: t });

export const findProduction = async (where: WhereOptions, t: Transaction) => Production.findOne({ where, include: includeRelations, transaction: t });

export const lockProduction = async (id: string, t: Transaction) => Production.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE });

export const updateProduction = async (id: string, data: Partial<ProductionAttributes>, t: Transaction) =>
  Production.update(data, { where: { id }, transaction: t });

/** Yang masih dikerjakan di atas, lalu yang terbaru */
export const findAllProductions = async (where: WhereOptions, page: number, limit: number, t: Transaction) => {
  const order: OrderItem[] = [[literal(`("Production"."status" = 'running')`), 'DESC'], ['created_at', 'DESC'], ['id', 'DESC']];
  const rows = await Production.findAll({ where, include: includeRelations, order, limit, offset: (page - 1) * limit, transaction: t });
  return { rows, count: await Production.count({ where, transaction: t }) };
};

/** Nomor produksi, nama produk, atau yang mengerjakan */
export const searchProductions = (keyword: string): WhereOptions => {
  const pattern = sequelize.escape(`%${keyword.replace(/[\\%_]/g, '\\$&')}%`);
  return { [Op.or]: ['production_no', 'product_name', 'worker_name'].map((column) => literal(`"Production"."${column}" ILIKE ${pattern}`)) };
};

/** Produksi berjalan yang memakai satu stok masuk */
export const findRunningProductionNo = async (inventory_id: string, t: Transaction): Promise<string | undefined> => {
  const running = await Production.findOne({
    where: { status: 'running' },
    attributes: ['production_no'],
    include: [{ model: MaterialUse, as: 'materials', attributes: [], where: { inventory_id }, required: true }],
    transaction: t,
  });
  return running?.production_no;
};

export const hasRunningProduction = async (product_id: string, t: Transaction): Promise<boolean> =>
  (await Production.count({ where: { product_id, status: 'running' }, transaction: t })) > 0;

/** Per produk: jumlah yang sedang dikerjakan dan belum masuk stok */
export const sumRunningQuantities = async (product_id: string[], t: Transaction): Promise<Map<string, number>> => {
  const rows = await Production.findAll({
    where: { product_id, status: 'running' },
    attributes: ['product_id', [fn('SUM', col('quantity')), 'quantity']],
    group: ['product_id'],
    transaction: t,
  });
  return new Map(rows.map((row) => [row.product_id, Number(row.quantity)]));
};
