import { literal, Op, type OrderItem, type Transaction, type WhereOptions } from 'sequelize';
import sequelize from '../../databases';
import Company from '../company/model';
import DebitNoteItem from '../debit-note-items/model';
import DebitNotePayment from '../debit-note-payments/model';
import PurchaseOrderItem from '../purchase-order-items/model';
import PurchaseOrder from '../purchase-orders/model';
import Purchase from '../purchases/model';
import SupplierAgreement from '../supplier-agreements/model';
import TradePromo from '../trade-promos/model';
import DebitNote, { type DebitNoteAttributes, type DebitNoteCreationAttributes } from './model';

const NEWEST: OrderItem[] = [['created_at', 'DESC'], ['id', 'DESC']];

const RELATIONS = [
  { model: Company, as: 'company', attributes: ['id', 'company_name', 'address', 'phone', 'bank_name', 'bank_account_no', 'bank_account_name'], paranoid: false },
  { model: TradePromo, as: 'promo' },
  { model: PurchaseOrder, as: 'purchase_order', attributes: ['id', 'po_no', 'created_at'] },
  { model: SupplierAgreement, as: 'agreement', attributes: ['id', 'agreement_no', 'name', 'max_amount', 'approved_at', 'approved_by'] },
  { model: Purchase, as: 'expense', attributes: ['id', 'purchase_number', 'purchase_date', 'total_amount', 'note', 'attachment_url'] },
  {
    model: DebitNoteItem,
    as: 'items',
    include: [
      { model: PurchaseOrderItem, as: 'order_item', attributes: ['id', 'name', 'unit', 'pack_unit', 'pack_size'] },
      { model: SupplierAgreement, as: 'agreement', attributes: ['id', 'agreement_no', 'approved_at', 'approved_by'] },
    ],
    separate: true,
    order: [[{ model: PurchaseOrderItem, as: 'order_item' }, 'name', 'ASC']] as OrderItem[],
  },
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

export const DEBIT_NOTE_STAGES = ['waiting', 'checking', 'open', 'paid', 'cancelled'] as const;
export type DebitNoteStage = (typeof DEBIT_NOTE_STAGES)[number];

const STAGES: Record<DebitNoteStage, WhereOptions> = {
  waiting: { status: ['proposed', 'revising'] },
  // supplier sudah mengirim bukti atau barangnya, tinggal dicek
  checking: { [Op.and]: [{ status: 'open' }, HAS_WAITING] },
  // resmi, tinggal menunggu supplier mengganti
  open: { [Op.and]: [{ status: 'open' }, { [Op.not]: HAS_WAITING }] },
  paid: { status: 'paid' },
  cancelled: { status: 'cancelled' },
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
    OR "DebitNote"."description" ILIKE ${pattern}
    OR EXISTS (SELECT 1 FROM purchase_orders o WHERE o.id = "DebitNote"."purchase_order_id" AND o.po_no ILIKE ${pattern})
    OR EXISTS (SELECT 1 FROM trade_promos p WHERE p.id = "DebitNote"."trade_promo_id" AND (p.name ILIKE ${pattern} OR p.promo_no ILIKE ${pattern})))`);
};

/** Pengeluaran yang sudah ditagih ke supplier dan debit note-nya tidak batal */
export const hasActiveClaim = async (expense_id: string, t: Transaction): Promise<boolean> =>
  (await DebitNote.findOne({ where: { expense_id, status: { [Op.ne]: 'cancelled' } }, attributes: ['id'], transaction: t })) !== null;
