import { literal, Op, type OrderItem, type Transaction, type WhereOptions } from 'sequelize';
import sequelize from '../../databases';
import Company from '../company/model';
import CreditNoteUse, { type CreditNoteUseCreationAttributes } from '../credit-note-uses/model';
import SalesOrder from '../sales-orders/model';
import CreditNote, { type CreditNoteAttributes, type CreditNoteCreationAttributes } from './model';

const NEWEST: OrderItem[] = [['created_at', 'DESC'], ['id', 'DESC']];

const RELATIONS = [
  { model: Company, as: 'company', attributes: ['id', 'company_name', 'address', 'phone'], paranoid: false },
  { model: SalesOrder, as: 'sales_order', attributes: ['id', 'so_no', 'status', 'created_at', 'total', 'paid_at'] },
  {
    model: CreditNoteUse,
    as: 'uses',
    include: [{ model: SalesOrder, as: 'sales_order', attributes: ['id', 'so_no', 'status'] }],
    separate: true,
    order: [['created_at', 'ASC'], ['id', 'ASC']] as OrderItem[],
  },
];

export const createCreditNote = (data: CreditNoteCreationAttributes, t: Transaction) => CreditNote.create(data, { transaction: t });

export const updateCreditNote = (id: string, data: Partial<CreditNoteAttributes>, t?: Transaction) => CreditNote.update(data, { where: { id }, transaction: t });

export const findCreditNote = (where: WhereOptions, t?: Transaction) => CreditNote.findOne({ where, include: RELATIONS, transaction: t });

export const findCreditNotes = (where: WhereOptions, t?: Transaction) => CreditNote.findAll({ where, include: RELATIONS, order: [['created_at', 'ASC'], ['id', 'ASC']], transaction: t });

export const lockCreditNotes = (ids: string[], t: Transaction) => CreditNote.findAll({ where: { id: ids }, attributes: ['id'], order: [['id', 'ASC']], transaction: t, lock: t.LOCK.UPDATE });

export const CREDIT_NOTE_STAGES = ['waiting', 'balance', 'transfer', 'done', 'cancelled'] as const;
export type CreditNoteStage = (typeof CREDIT_NOTE_STAGES)[number];

const STAGES: Record<CreditNoteStage, WhereOptions> = {
  // belum resmi: menunggu izin Owner atau jawaban customer
  waiting: { status: ['review', 'proposed', 'revising'] },
  balance: { status: 'balance' },
  transfer: { status: 'transfer' },
  done: { status: 'done' },
  cancelled: { status: 'cancelled' },
};

export const findAllCreditNotes = async (scope: WhereOptions, stage: CreditNoteStage | undefined, page: number, limit: number, t: Transaction) => {
  const where = { [Op.and]: [scope, stage ? STAGES[stage] : {}] };
  const rows = await CreditNote.findAll({ where, include: RELATIONS, order: NEWEST, limit, offset: (page - 1) * limit, transaction: t });
  return { rows, count: await CreditNote.count({ where, transaction: t }) };
};

export const searchCreditNotes = (keyword: string): WhereOptions => {
  const pattern = sequelize.escape(`%${keyword.replace(/[\\%_]/g, '\\$&')}%`);
  return literal(`("CreditNote"."note_no" ILIKE ${pattern} OR "CreditNote"."customer_name" ILIKE ${pattern} OR "CreditNote"."customer_phone" LIKE ${pattern}
    OR EXISTS (SELECT 1 FROM sales_orders o WHERE o.id = "CreditNote"."sales_order_id" AND o.so_no ILIKE ${pattern}))`);
};

/** Semua credit note yang tidak batal untuk satu SO, supaya jumlahnya tidak melebihi nilai SO-nya */
export const sumOrderNotes = async (sales_order_id: string, except: string | null, t: Transaction): Promise<number> =>
  Number(
    (await CreditNote.sum('amount', {
      where: { sales_order_id, status: { [Op.ne]: 'cancelled' }, ...(except && { id: { [Op.ne]: except } }) },
      transaction: t,
    })) ?? 0
  );

export const createUses = (rows: CreditNoteUseCreationAttributes[], t: Transaction) => CreditNoteUse.bulkCreate(rows, { transaction: t });

/** Saldo yang dipakai SO ini, untuk invoice dan layar penjual */
export const findOrderUses = (sales_order_ids: string[], t?: Transaction) =>
  CreditNoteUse.findAll({
    where: { sales_order_id: sales_order_ids },
    include: [{ model: CreditNote, as: 'credit_note', attributes: ['id', 'note_no', 'type', 'description'] }],
    order: [['created_at', 'ASC'], ['id', 'ASC']],
    transaction: t,
  });
