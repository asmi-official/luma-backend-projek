import { Transaction, WhereOptions, OrderItem, fn, col } from 'sequelize';
import Purchase, { PurchaseCreationAttributes } from './model';
import PurchaseItem from '../purchase-items/model';
import Company from '../company/model';
import PurchaseOrder from '../purchase-orders/model';

// kolom yang ikut di response — secukupnya untuk ditampilkan di list & detail
const includeRelations = [
  {
    model: PurchaseItem,
    as: 'items',
    attributes: [
      'id',
      'item_name',
      'product_id',
      'quantity',
      'unit',
      'unit_price',
      'subtotal',
    ],
    separate: true,
    order: [['created_at', 'ASC']] as OrderItem[],
  },
  {
    model: Company,
    as: 'company',
    attributes: ['id', 'company_name', 'company_code', 'company_cabang'],
    required: false,
  },
  { model: PurchaseOrder, as: 'purchase_order', attributes: ['id', 'po_no'], required: false },
];

export const createPurchase = async (
  data: PurchaseCreationAttributes,
  t?: Transaction
) => {
  return Purchase.create(data, { transaction: t });
};

export const findAllPurchases = async (
  where: WhereOptions,
  order: OrderItem[],
  page: number,
  limit: number,
  t?: Transaction
) => {
  return Purchase.findAndCountAll({
    where,
    include: includeRelations,
    order: order.length ? order : [['purchase_date', 'DESC'], ['id', 'DESC']],
    limit,
    offset: (page - 1) * limit,
    distinct: true,
    transaction: t,
  });
};

export const findPurchaseById = async (id: string, t?: Transaction) => {
  return Purchase.findByPk(id, {
    include: includeRelations,
    transaction: t,
  });
};

// ringkasan untuk kartu di halaman Pengeluaran:
// jumlah dokumen per status + total belanja yang sudah Selesai
export const countPurchaseSummary = async (
  where: WhereOptions,
  t?: Transaction
): Promise<{
  count_draft: number;
  count_selesai: number;
  count_void: number;
  total_belanja: string;
}> => {
  const rows = (await Purchase.findAll({
    where,
    attributes: [
      'status',
      [fn('COUNT', col('id')), 'total_dokumen'],
      [fn('COALESCE', fn('SUM', col('total_amount')), 0), 'total_nominal'],
    ],
    group: ['status'],
    raw: true,
    transaction: t,
  })) as unknown as { status: string; total_dokumen: string; total_nominal: string }[];

  let count_draft = 0;
  let count_selesai = 0;
  let count_void = 0;
  let total_belanja = '0';

  for (const row of rows) {
    const total = Number(row.total_dokumen);

    if (row.status === 'Draft') count_draft = total;
    else if (row.status === 'Void') count_void = total;
    else if (row.status === 'Selesai') {
      count_selesai = total;
      // total belanja hanya menghitung dokumen Selesai —
      // Draft belum pasti terjadi, Void dibatalkan
      total_belanja = String(Number(row.total_nominal));
    }
  }

  return { count_draft, count_selesai, count_void, total_belanja };
};

export const updatePurchase = async (
  id: string,
  data: Partial<PurchaseCreationAttributes>,
  t?: Transaction
) => {
  return Purchase.update(data, { where: { id }, transaction: t });
};

// soft delete: deleted_by diisi dulu karena destroy() hanya mengisi deleted_at
export const deletePurchase = async (
  id: string,
  deleted_by: string,
  t?: Transaction
) => {
  await Purchase.update({ deleted_by }, { where: { id }, transaction: t });
  return Purchase.destroy({ where: { id }, transaction: t });
};

export const lockPurchase = async (id: string, t: Transaction) => Purchase.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE });
