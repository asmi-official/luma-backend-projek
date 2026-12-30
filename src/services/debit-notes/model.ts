import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';
import type Company from '../company/model';
import type DebitNoteItem from '../debit-note-items/model';
import type DebitNotePayment from '../debit-note-payments/model';
import type PurchaseOrder from '../purchase-orders/model';
import type Purchase from '../purchases/model';
import type SupplierAgreement from '../supplier-agreements/model';
import type TradePromoUsage from '../trade-promo-usages/model';
import type { AgreementEntry } from '../trade-promos/model';
import type TradePromo from '../trade-promos/model';

// proposed  → klaim terkirim, menunggu persetujuan supplier
// revising  → supplier minta diubah
// open      → resmi: supplier setuju mengganti, tetapi belum semuanya diterima
// paid      → lunas, sesudah bukti atau barangnya disetujui pihak usaha
// cancelled → tidak jadi; SO-nya bisa diklaim lagi
export const DEBIT_NOTE_STATUSES = ['proposed', 'revising', 'open', 'paid', 'cancelled'] as const;
export type DebitNoteStatus = (typeof DEBIT_NOTE_STATUSES)[number];

/** promo dan bonus = klaim promo supplier, price = harga PO lebih mahal dari yang benar, cost = biaya yang ditanggung supplier */
export const DEBIT_NOTE_TYPES = ['promo', 'bonus', 'price', 'cost'] as const;
export type DebitNoteType = (typeof DEBIT_NOTE_TYPES)[number];

export interface DebitNoteAttributes {
  id: string;
  note_no: string;
  status: DebitNoteStatus;
  type: DebitNoteType;
  /** Hanya untuk promo dan bonus */
  trade_promo_id: string | null;
  /** Hanya untuk price dan cost */
  purchase_order_id: string | null;
  /** cost: kesepakatan biayanya, kosong kalau belum ada. Untuk price ada di tiap barangnya */
  supplier_agreement_id: string | null;
  /** cost: Pengeluaran yang ditagih */
  expense_id: string | null;
  /** cost: nama biayanya. price: penjelasan kalau harganya belum pernah disepakati */
  description: string | null;
  proof_url: string | null;
  supplier_id: string;
  supplier_name: string;
  supplier_contact: string;
  supplier_phone: string;
  amount: string | number;
  // hanya untuk klaim barang gratis: amount = quantity x unit_value
  quantity: number | null;
  unit_value: string | number | null;
  issued_by: string;
  history: AgreementEntry[];
  approved_at: Date | null;
  approved_by: string | null;
  pay_by: string | null;
  paid_at: Date | null;
  paid_by: string | null;
  cancelled_at: Date | null;
  cancelled_by: string | null;
  cancel_reason: string | null;
  document_sent_at: Date | null;
  last_reminded_on: string | null;
  check_code: string;
  company_id: string;
  owner_id: string;
  created_by: string;
  updated_by: string;
}

type Generated =
  | 'approved_at' | 'approved_by' | 'pay_by' | 'paid_at' | 'paid_by' | 'cancelled_at' | 'cancelled_by' | 'cancel_reason' | 'document_sent_at' | 'last_reminded_on' | 'check_code' | 'history' | 'trade_promo_id' | 'purchase_order_id' | 'supplier_agreement_id' | 'expense_id' | 'description' | 'proof_url' | 'quantity' | 'unit_value';
export type DebitNoteCreationAttributes = Optional<DebitNoteAttributes, Generated>;

class DebitNote extends Model<DebitNoteAttributes, DebitNoteCreationAttributes> implements DebitNoteAttributes {
  declare id: string;
  declare note_no: string;
  declare status: DebitNoteStatus;
  declare type: DebitNoteType;
  declare trade_promo_id: string | null;
  declare purchase_order_id: string | null;
  declare supplier_agreement_id: string | null;
  declare expense_id: string | null;
  declare description: string | null;
  declare proof_url: string | null;
  declare supplier_id: string;
  declare supplier_name: string;
  declare supplier_contact: string;
  declare supplier_phone: string;
  declare amount: number;
  declare quantity: number | null;
  declare unit_value: number | null;
  declare issued_by: string;
  declare history: AgreementEntry[];
  declare approved_at: Date | null;
  declare approved_by: string | null;
  declare pay_by: string | null;
  declare paid_at: Date | null;
  declare paid_by: string | null;
  declare cancelled_at: Date | null;
  declare cancelled_by: string | null;
  declare cancel_reason: string | null;
  declare document_sent_at: Date | null;
  declare last_reminded_on: string | null;
  declare check_code: string;
  declare company_id: string;
  declare owner_id: string;
  declare created_by: string;
  declare updated_by: string;
  declare created_at: Date;
  declare updated_at: Date;
  declare company: Company;
  declare promo: TradePromo | null;
  declare purchase_order: Pick<PurchaseOrder, 'id' | 'po_no' | 'created_at'> | null;
  declare agreement: Pick<SupplierAgreement, 'id' | 'agreement_no' | 'name' | 'max_amount' | 'approved_at' | 'approved_by'> | null;
  declare expense: Pick<Purchase, 'id' | 'purchase_number' | 'purchase_date' | 'total_amount' | 'note' | 'attachment_url'> | null;
  declare items: DebitNoteItem[];
  declare usages: TradePromoUsage[];
  /** Terlama dulu */
  declare payments: DebitNotePayment[];

  static associate(models: Record<string, any>): void {
    // foreign key-nya dibuat lewat migration
    DebitNote.belongsTo(models['Company'], { foreignKey: 'company_id', as: 'company', constraints: false });
    DebitNote.belongsTo(models['TradePromo'], { foreignKey: 'trade_promo_id', as: 'promo', constraints: false });
    DebitNote.belongsTo(models['PurchaseOrder'], { foreignKey: 'purchase_order_id', as: 'purchase_order', constraints: false });
    DebitNote.belongsTo(models['SupplierAgreement'], { foreignKey: 'supplier_agreement_id', as: 'agreement', constraints: false });
    DebitNote.belongsTo(models['Purchase'], { foreignKey: 'expense_id', as: 'expense', constraints: false });
    DebitNote.hasMany(models['DebitNoteItem'], { foreignKey: 'debit_note_id', as: 'items', constraints: false });
    DebitNote.hasMany(models['TradePromoUsage'], { foreignKey: 'debit_note_id', as: 'usages', constraints: false });
    DebitNote.hasMany(models['DebitNotePayment'], { foreignKey: 'debit_note_id', as: 'payments', constraints: false });
  }
}

const money = (name: 'amount' | 'unit_value', allowNull: boolean) => ({
  type: DataTypes.DECIMAL(18, 2),
  allowNull,
  get(this: DebitNote) {
    const value = this.getDataValue(name);
    return value === null || value === undefined ? value : Number(value);
  },
});

DebitNote.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    note_no: { type: DataTypes.STRING(100), allowNull: false },
    status: { type: DataTypes.STRING(20), allowNull: false },
    type: { type: DataTypes.STRING(10), allowNull: false },
    trade_promo_id: { type: DataTypes.UUID, allowNull: true },
    purchase_order_id: { type: DataTypes.UUID, allowNull: true },
    supplier_agreement_id: { type: DataTypes.UUID, allowNull: true },
    expense_id: { type: DataTypes.UUID, allowNull: true },
    description: { type: DataTypes.STRING(200), allowNull: true },
    proof_url: { type: DataTypes.TEXT, allowNull: true },
    supplier_id: { type: DataTypes.UUID, allowNull: false },
    supplier_name: { type: DataTypes.STRING(255), allowNull: false },
    supplier_contact: { type: DataTypes.STRING(255), allowNull: false },
    supplier_phone: { type: DataTypes.STRING(30), allowNull: false },
    amount: money('amount', false),
    quantity: { type: DataTypes.INTEGER, allowNull: true },
    unit_value: { ...money('unit_value', true), type: DataTypes.DECIMAL(14, 2) },
    issued_by: { type: DataTypes.STRING(100), allowNull: false },
    history: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
    approved_at: { type: DataTypes.DATE, allowNull: true },
    approved_by: { type: DataTypes.STRING(100), allowNull: true },
    pay_by: { type: DataTypes.DATEONLY, allowNull: true },
    paid_at: { type: DataTypes.DATE, allowNull: true },
    paid_by: { type: DataTypes.STRING(100), allowNull: true },
    cancelled_at: { type: DataTypes.DATE, allowNull: true },
    cancelled_by: { type: DataTypes.STRING(100), allowNull: true },
    cancel_reason: { type: DataTypes.STRING(200), allowNull: true },
    document_sent_at: { type: DataTypes.DATE, allowNull: true },
    last_reminded_on: { type: DataTypes.DATEONLY, allowNull: true },
    check_code: { type: DataTypes.UUID, allowNull: false, defaultValue: DataTypes.UUIDV4 },
    company_id: { type: DataTypes.UUID, allowNull: false },
    owner_id: { type: DataTypes.UUID, allowNull: false },
    created_by: { type: DataTypes.STRING, allowNull: false },
    updated_by: { type: DataTypes.STRING, allowNull: false },
  },
  { sequelize, tableName: 'debit_notes', underscored: true, createdAt: 'created_at', updatedAt: 'updated_at' }
);

export default DebitNote;
