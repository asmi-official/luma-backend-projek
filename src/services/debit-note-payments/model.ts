import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';
import type PurchaseOrder from '../purchase-orders/model';

/** transfer = uang ke rekening usaha, offset = memotong tagihan PO supplier itu, goods = barang pengganti */
export const REPAYMENT_METHODS = ['transfer', 'offset', 'goods'] as const;
export type RepaymentMethod = (typeof REPAYMENT_METHODS)[number];
export type RepaymentStatus = 'waiting' | 'accepted' | 'rejected';

/** Satu penggantian yang dikirim supplier. Belum mengubah apa pun sampai pihak usaha menyetujuinya */
export interface DebitNotePaymentAttributes {
  id: string;
  debit_note_id: string;
  method: RepaymentMethod;
  status: RepaymentStatus;
  /** Yang dinyatakan supplier; untuk goods nilai barangnya */
  amount: string | number;
  quantity: number | null;
  purchase_order_id: string | null;
  sent_on: string;
  proof_url: string | null;
  sent_by: string;
  // yang benar-benar diterima
  accepted_amount: string | number | null;
  accepted_quantity: number | null;
  photo_url: string | null;
  reject_reason: string | null;
  decided_at: Date | null;
  decided_by: string | null;
  owner_id: string;
}

type Later = 'id' | 'status' | 'accepted_amount' | 'accepted_quantity' | 'photo_url' | 'reject_reason' | 'decided_at' | 'decided_by';
export type DebitNotePaymentCreationAttributes = Optional<DebitNotePaymentAttributes, Later>;

class DebitNotePayment extends Model<DebitNotePaymentAttributes, DebitNotePaymentCreationAttributes> implements DebitNotePaymentAttributes {
  declare id: string;
  declare debit_note_id: string;
  declare method: RepaymentMethod;
  declare status: RepaymentStatus;
  declare amount: number;
  declare quantity: number | null;
  declare purchase_order_id: string | null;
  declare sent_on: string;
  declare proof_url: string | null;
  declare sent_by: string;
  declare accepted_amount: number | null;
  declare accepted_quantity: number | null;
  declare photo_url: string | null;
  declare reject_reason: string | null;
  declare decided_at: Date | null;
  declare decided_by: string | null;
  declare owner_id: string;
  declare created_at: Date;
  declare purchase_order: Pick<PurchaseOrder, 'id' | 'po_no'> | null;

  static associate(models: Record<string, any>): void {
    DebitNotePayment.belongsTo(models['PurchaseOrder'], { foreignKey: 'purchase_order_id', as: 'purchase_order', constraints: false });
  }
}

const money = (name: 'amount' | 'accepted_amount', allowNull: boolean) => ({
  type: DataTypes.DECIMAL(18, 2),
  allowNull,
  get(this: DebitNotePayment) {
    const value = this.getDataValue(name);
    return value === null || value === undefined ? value : Number(value);
  },
});

DebitNotePayment.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    debit_note_id: { type: DataTypes.UUID, allowNull: false },
    method: { type: DataTypes.STRING(10), allowNull: false },
    status: { type: DataTypes.STRING(10), allowNull: false, defaultValue: 'waiting' },
    amount: money('amount', false),
    quantity: { type: DataTypes.INTEGER, allowNull: true },
    purchase_order_id: { type: DataTypes.UUID, allowNull: true },
    sent_on: { type: DataTypes.DATEONLY, allowNull: false },
    proof_url: { type: DataTypes.TEXT, allowNull: true },
    sent_by: { type: DataTypes.STRING(100), allowNull: false },
    accepted_amount: money('accepted_amount', true),
    accepted_quantity: { type: DataTypes.INTEGER, allowNull: true },
    photo_url: { type: DataTypes.TEXT, allowNull: true },
    reject_reason: { type: DataTypes.STRING(200), allowNull: true },
    decided_at: { type: DataTypes.DATE, allowNull: true },
    decided_by: { type: DataTypes.STRING(100), allowNull: true },
    owner_id: { type: DataTypes.UUID, allowNull: false },
  },
  { sequelize, tableName: 'debit_note_payments', underscored: true, createdAt: 'created_at', updatedAt: false }
);

export default DebitNotePayment;
