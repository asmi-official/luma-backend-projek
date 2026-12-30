import { literal, Op, type OrderItem, type Transaction, type WhereOptions } from 'sequelize';
import sequelize from '../../databases';
import Company from '../company/model';
import DebitNotePayment from '../debit-note-payments/model';
import PurchaseOrder from '../purchase-orders/model';
import TradePromo from '../trade-promos/model';
import DebitNote, { type DebitNoteAttributes, type DebitNoteCreationAttributes } from './model';

const NEWEST: OrderItem[] = [['created_at', 'DESC'], ['id', 'DESC']];

const RELATIONS = [
  { model: Company, as: 'company', attributes: ['id', 'company_name', 'address', 'phone', 'bank_name', 'bank_account_no', 'bank_account_name'], paranoid: false },
  { model: TradePromo, as: 'promo' },
  {
    model: DebitNotePayment,
    as: 'payments',
    include: [{ model: PurchaseOrder, as: 'purchase_order', attributes: ['id', 'po_no'] }],
    separate: true,
    order: [['created_at', 'ASC'], ['id', 'ASC']] as OrderItem[],
  },
];

export const createDebitNote = async (data: DebitNoteCreationAttributes, t: Transaction) => DebitNote.create(data, { transaction: t });

export const updateDebitNote = async (id: string, data: Partial<DebitNoteAttributes>, t?: Transaction) => DebitNote.update(data, { where: { id }, transaction: t });

export const findDebitNote = async (where: WhereOptions, t?: Transaction) => DebitNote.findOne({ where, include: RELATIONS, transaction: t });

export const lockDebitNote = async (id: string, t: Transaction) => DebitNote.findByPk(id, { attributes: ['id'], transaction: t, lock: t.LOCK.UPDATE });

const HAS_WAITING = literal(`EXISTS (SELECT 1 FROM debit_note_payments p WHERE p.debit_note_id = "DebitNote"."id" AND p.status = 'waiting')`);

export const DEBIT_NOTE_STAGES = ['running', 'checking', 'history'] as const;
export type DebitNoteStage = (typeof DEBIT_NOTE_STAGES)[number];

const STAGES: Record<DebitNoteStage, WhereOptions> = {
  running: { status: ['proposed', 'revising', 'open'] },
  // supplier sudah mengirim bukti atau barangnya, tinggal dicek
  checking: { [Op.and]: [{ status: 'open' }, HAS_WAITING] },
  history: { status: ['paid', 'cancelled'] },
};

export const findAllDebitNotes = async (scope: WhereOptions, stage: DebitNoteStage | undefined, page: number, limit: number, t: Transaction) => {
  const where = { [Op.and]: [scope, stage ? STAGES[stage] : {}] };
  const [rows, count] = [
    await DebitNote.findAll({ where, include: RELATIONS, order: NEWEST, limit, offset: (page - 1) * limit, transaction: t }),
    await DebitNote.count({ where, transaction: t }),
  ];
  return { rows, count };
};

export const searchNotes = (keyword: string): WhereOptions => {
  const pattern = sequelize.escape(`%${keyword.replace(/[\\%_]/g, '\\$&')}%`);
  return literal(`("DebitNote"."note_no" ILIKE ${pattern} OR "DebitNote"."supplier_name" ILIKE ${pattern}
    OR EXISTS (SELECT 1 FROM trade_promos p WHERE p.id = "DebitNote"."trade_promo_id" AND (p.name ILIKE ${pattern} OR p.promo_no ILIKE ${pattern})))`);
};
