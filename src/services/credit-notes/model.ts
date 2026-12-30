import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';
import type Company from '../company/model';
import type CreditNoteUse from '../credit-note-uses/model';
import type SalesOrder from '../sales-orders/model';
import type { AgreementEntry } from '../trade-promos/model';

// review    → dibuat karyawan, menunggu Owner mengizinkan; belum terkirim ke customer
// proposed  → terkirim, menunggu customer menekan Saya Setuju
// revising  → customer minta diubah
// transfer  → disetujui; sisanya menunggu ditransfer ke rekening customer
// balance   → disetujui; sisanya tersimpan jadi saldo customer (habis atau belum dilihat dari pemakaiannya)
// done      → selesai: semuanya memotong tagihan, atau sudah ditransfer
// cancelled → tidak jadi, sebelum disetujui customer
export const CREDIT_NOTE_STATUSES = ['review', 'proposed', 'revising', 'transfer', 'balance', 'done', 'cancelled'] as const;
export type CreditNoteStatus = (typeof CREDIT_NOTE_STATUSES)[number];

/** price = harga di invoice kemahalan, discount = potongan menyusul, cost = biaya yang ditalangi customer */
export const CREDIT_NOTE_TYPES = ['price', 'discount', 'cost'] as const;
export type CreditNoteType = (typeof CREDIT_NOTE_TYPES)[number];

/** Uang yang tidak bisa memotong tagihan, karena SO-nya sudah lunas atau potongannya lebih besar dari sisanya */
export type ExcessUse = 'balance' | 'transfer';

/** Salah harga: harga yang benar per satuan di SO */
export type CreditNoteItem = { sales_order_item_id: string; name: string; unit: string; quantity: number; billed_price: number; correct_price: number; amount: number };

export interface CreditNoteAttributes {
  id: string;
  note_no: string;
  status: CreditNoteStatus;
  type: CreditNoteType;
  sales_order_id: string;
  customer_name: string;
  contact_name: string;
  customer_phone: string;
  items: CreditNoteItem[];
  amount: string | number;
  excess_use: ExcessUse | null;
  bill_amount: string | number;
  balance_amount: string | number;
  transfer_amount: string | number;
  description: string;
  refund_account: string | null;
  transfer_proof_url: string | null;
  transferred_at: Date | null;
  transferred_by: string | null;
  issued_by: string;
  history: AgreementEntry[];
  allowed_at: Date | null;
  allowed_by: string | null;
  approved_at: Date | null;
  approved_by: string | null;
  cancelled_at: Date | null;
  cancelled_by: string | null;
  cancel_reason: string | null;
  document_sent_at: Date | null;
  check_code: string;
  company_id: string;
  owner_id: string;
  created_by: string;
  updated_by: string;
}

type Generated =
  | 'bill_amount' | 'balance_amount' | 'transfer_amount' | 'refund_account' | 'transfer_proof_url' | 'transferred_at' | 'transferred_by' | 'allowed_at' | 'allowed_by'
  | 'approved_at' | 'approved_by' | 'cancelled_at' | 'cancelled_by' | 'cancel_reason' | 'document_sent_at' | 'check_code' | 'excess_use' | 'items' | 'history';
export type CreditNoteCreationAttributes = Optional<CreditNoteAttributes, Generated>;

class CreditNote extends Model<CreditNoteAttributes, CreditNoteCreationAttributes> implements CreditNoteAttributes {
  declare id: string;
  declare note_no: string;
  declare status: CreditNoteStatus;
  declare type: CreditNoteType;
  declare sales_order_id: string;
  declare customer_name: string;
  declare contact_name: string;
  declare customer_phone: string;
  declare items: CreditNoteItem[];
  declare amount: number;
  declare excess_use: ExcessUse | null;
  declare bill_amount: number;
  declare balance_amount: number;
  declare transfer_amount: number;
  declare description: string;
  declare refund_account: string | null;
  declare transfer_proof_url: string | null;
  declare transferred_at: Date | null;
  declare transferred_by: string | null;
  declare issued_by: string;
  declare history: AgreementEntry[];
  declare allowed_at: Date | null;
  declare allowed_by: string | null;
  declare approved_at: Date | null;
  declare approved_by: string | null;
  declare cancelled_at: Date | null;
  declare cancelled_by: string | null;
  declare cancel_reason: string | null;
  declare document_sent_at: Date | null;
  declare check_code: string;
  declare company_id: string;
  declare owner_id: string;
  declare created_by: string;
  declare updated_by: string;
  declare created_at: Date;
  declare updated_at: Date;
  declare company: Company;
  declare sales_order: Pick<SalesOrder, 'id' | 'so_no' | 'status' | 'created_at' | 'total' | 'paid_at'>;
  /** Saldo yang sudah dipakai SO lain, terlama dulu */
  declare uses: CreditNoteUse[];

  static associate(models: Record<string, any>): void {
    // foreign key-nya dibuat lewat migration
    CreditNote.belongsTo(models['Company'], { foreignKey: 'company_id', as: 'company', constraints: false });
    CreditNote.belongsTo(models['SalesOrder'], { foreignKey: 'sales_order_id', as: 'sales_order', constraints: false });
    CreditNote.hasMany(models['CreditNoteUse'], { foreignKey: 'credit_note_id', as: 'uses', constraints: false });
  }
}

const money = (name: 'amount' | 'bill_amount' | 'balance_amount' | 'transfer_amount') => ({
  type: DataTypes.DECIMAL(18, 2),
  allowNull: false,
  defaultValue: 0,
  get(this: CreditNote) {
    return Number(this.getDataValue(name));
  },
});

CreditNote.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    note_no: { type: DataTypes.STRING(100), allowNull: false },
    status: { type: DataTypes.STRING(20), allowNull: false },
    type: { type: DataTypes.STRING(10), allowNull: false },
    sales_order_id: { type: DataTypes.UUID, allowNull: false },
    customer_name: { type: DataTypes.STRING(255), allowNull: false },
    contact_name: { type: DataTypes.STRING(255), allowNull: false },
    customer_phone: { type: DataTypes.STRING(30), allowNull: false },
    items: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
    amount: money('amount'),
    excess_use: { type: DataTypes.STRING(10), allowNull: true },
    bill_amount: money('bill_amount'),
    balance_amount: money('balance_amount'),
    transfer_amount: money('transfer_amount'),
    description: { type: DataTypes.STRING(300), allowNull: false },
    refund_account: { type: DataTypes.STRING(150), allowNull: true },
    transfer_proof_url: { type: DataTypes.TEXT, allowNull: true },
    transferred_at: { type: DataTypes.DATE, allowNull: true },
    transferred_by: { type: DataTypes.STRING(100), allowNull: true },
    issued_by: { type: DataTypes.STRING(100), allowNull: false },
    history: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
    allowed_at: { type: DataTypes.DATE, allowNull: true },
    allowed_by: { type: DataTypes.STRING(100), allowNull: true },
    approved_at: { type: DataTypes.DATE, allowNull: true },
    approved_by: { type: DataTypes.STRING(100), allowNull: true },
    cancelled_at: { type: DataTypes.DATE, allowNull: true },
    cancelled_by: { type: DataTypes.STRING(100), allowNull: true },
    cancel_reason: { type: DataTypes.STRING(200), allowNull: true },
    document_sent_at: { type: DataTypes.DATE, allowNull: true },
    check_code: { type: DataTypes.UUID, allowNull: false, defaultValue: DataTypes.UUIDV4 },
    company_id: { type: DataTypes.UUID, allowNull: false },
    owner_id: { type: DataTypes.UUID, allowNull: false },
    created_by: { type: DataTypes.STRING, allowNull: false },
    updated_by: { type: DataTypes.STRING, allowNull: false },
  },
  { sequelize, tableName: 'credit_notes', underscored: true, createdAt: 'created_at', updatedAt: 'updated_at' }
);

export default CreditNote;
