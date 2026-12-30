import { literal, Op, type OrderItem, type Transaction, type WhereOptions } from 'sequelize';
import PurchaseOrderItem from '../purchase-order-items/model';
import PurchaseOrder from '../purchase-orders/model';
import SalesOrder from '../sales-orders/model';
import BonusShare, { type BonusShareAttributes, type BonusShareCreationAttributes } from './model';

// potongan (tanpa barang) sesudah barangnya
const OLDEST: OrderItem[] = [['created_at', 'ASC'], ['purchase_order_item_id', 'ASC'], ['id', 'ASC']];

const itemInclude = { model: PurchaseOrderItem, as: 'item', attributes: ['id', 'name', 'unit'] };
const purchaseOrderInclude = { model: PurchaseOrder, as: 'purchase_order', attributes: ['id', 'po_no', 'company_id'] };

/** Pembagian per PO, termasuk yang sudah ditarik */
export const sharesInclude = {
  model: BonusShare,
  as: 'shares',
  include: [itemInclude, { model: SalesOrder, as: 'sales_order', attributes: ['id', 'so_no', 'status'] }],
  separate: true,
  order: OLDEST,
};

export const createShares = async (shares: BonusShareCreationAttributes[], t: Transaction) => BonusShare.bulkCreate(shares, { transaction: t });

export const updateShare = async (id: string, data: Partial<BonusShareAttributes>, t: Transaction) => BonusShare.update(data, { where: { id }, transaction: t });

/** Yang disimpan untuk SO berikutnya dari satu customer di satu cabang */
export const findWaitingShares = async ({ owner_id, company_id, customer_phone }: { owner_id: string; company_id: string; customer_phone: string }, t: Transaction, where: WhereOptions = {}) =>
  BonusShare.findAll({
    where: { ...where, owner_id, customer_phone, sales_order_id: null, cancelled_at: null },
    include: [{ ...purchaseOrderInclude, where: { company_id }, required: true }, itemInclude],
    order: OLDEST,
    transaction: t,
  });

/** Dikunci supaya jatah yang sama tidak masuk ke dua SO */
export const lockShares = async (ids: string[], t: Transaction) => BonusShare.findAll({ where: { id: ids }, attributes: ['id'], transaction: t, lock: t.LOCK.UPDATE });

/** Asal bonus dan potongan di beberapa SO, untuk layar penjual */
export const findOrderShares = async (sales_order_ids: string[], t: Transaction) =>
  BonusShare.findAll({ where: { sales_order_id: sales_order_ids, cancelled_at: null }, include: [purchaseOrderInclude, itemInclude], order: OLDEST, transaction: t });

/** PO yang bonusnya baru dibagikan ke SO. Ditandai sebelum dikirim, supaya satu pembagian tidak dikabarkan dua kali */
export const claimUnreported = async (): Promise<string[]> => {
  const [, rows] = await BonusShare.update(
    { reported_at: new Date() },
    {
      where: {
        [Op.and]: [
          { reported_at: null, cancelled_at: null },
          literal(`EXISTS (SELECT 1 FROM sales_orders o WHERE o.id = "bonus_shares"."sales_order_id" AND o.status NOT IN ('rejected', 'cancelled'))`),
        ],
      },
      returning: true,
    }
  );
  return [...new Set(rows.map(({ purchase_order_id }) => purchase_order_id))];
};
