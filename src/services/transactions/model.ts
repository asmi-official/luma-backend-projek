import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';

// - pending   : QRIS, nomor VA, atau tagihan e-wallet sudah dibuat, uangnya belum diterima
// - paid      : lunas, stok produk sudah berkurang
// - cancelled : tidak jadi dibayar
// - refunded  : uangnya dikembalikan penuh
export type TransactionStatus = 'pending' | 'paid' | 'cancelled' | 'refunded';

/** Bukti pembayaran dari pihak yang menerima uangnya. Isinya disalin apa adanya dari balasan mereka */
export interface PaymentProof {
  provider: 'MIDTRANS';
  transaction_id: string | null;
  /** Nomor referensi dari penyedia QRIS, kalau dikirim Midtrans */
  reference_id: string | null;
  transaction_status: string;
  gross_amount: string | null;
  /** Aplikasi yang dipakai pelanggan membayar, mis. gopay */
  issuer: string | null;
  acquirer: string | null;
  /** Khusus Virtual Account */
  bank?: string;
  va_number?: string;
  /** Khusus Mandiri: kode perusahaan yang diisi bersama va_number */
  biller_code?: string;
  /** Waktu WIB dari Midtrans */
  settlement_time: string | null;
}

// kolom DECIMAL dikembalikan Sequelize sebagai string
export interface TransactionAttributes {
  id: string;
  transaction_no: string;      // nomor di struk, sama dengan order_id di Midtrans
  source_id: string;           // flex_params TRANSACTION_SOURCE
  payment_method_id: string;   // flex_params PAYMENT_METHODS
  status: TransactionStatus;
  status_note?: string | null;
  subtotal: string | number;   // setelah promo
  discount: string | number;   // hemat dari promo, sudah dipotong di subtotal
  tax: string | number;
  total: string | number;      // subtotal + tax
  paid_at?: Date | null;
  payment_proof?: PaymentProof | null;
  is_test: boolean;            // dibayar lewat Midtrans Sandbox: tidak memotong stok dan tidak dihitung sebagai penjualan
  company_id: string;
  owner_id: string;
  user_id: string;             // kasir
  created_at?: Date;
  created_by: string;
  updated_at?: Date;
  updated_by: string;
}

export interface TransactionCreationAttributes
  extends Optional<TransactionAttributes, 'id' | 'status_note' | 'paid_at' | 'payment_proof' | 'is_test'> {}

class SalesTransaction
  extends Model<TransactionAttributes, TransactionCreationAttributes>
  implements TransactionAttributes
{
  declare id: string;
  declare transaction_no: string;
  declare source_id: string;
  declare payment_method_id: string;
  declare status: TransactionStatus;
  declare status_note: string | null;
  declare subtotal: string;
  declare discount: string;
  declare tax: string;
  declare total: string;
  declare paid_at: Date | null;
  declare payment_proof: PaymentProof | null;
  declare is_test: boolean;
  declare company_id: string;
  declare owner_id: string;
  declare user_id: string;
  declare created_at: Date;
  declare created_by: string;
  declare updated_at: Date;
  declare updated_by: string;

  // foreign key dikelola lewat migration, asosiasi ini hanya untuk include
  static associate(models: Record<string, any>): void {
    SalesTransaction.hasMany(models['TransactionItem'], { foreignKey: 'transaction_id', as: 'items', constraints: false });
    SalesTransaction.belongsTo(models['FlexParam'], { foreignKey: 'source_id', as: 'source', constraints: false });
    SalesTransaction.belongsTo(models['FlexParam'], { foreignKey: 'payment_method_id', as: 'payment_method', constraints: false });
    SalesTransaction.belongsTo(models['Company'], { foreignKey: 'company_id', as: 'company', constraints: false });
    SalesTransaction.belongsTo(models['User'], { foreignKey: 'user_id', as: 'cashier', constraints: false });
  }
}

SalesTransaction.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    transaction_no: { type: DataTypes.STRING(100), allowNull: false },
    source_id: { type: DataTypes.UUID, allowNull: false },
    payment_method_id: { type: DataTypes.UUID, allowNull: false },
    status: { type: DataTypes.STRING(20), allowNull: false },
    status_note: { type: DataTypes.STRING(255), allowNull: true },
    subtotal: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    discount: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    tax: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    total: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    paid_at: { type: DataTypes.DATE, allowNull: true },
    payment_proof: { type: DataTypes.JSONB, allowNull: true },
    is_test: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    company_id: { type: DataTypes.UUID, allowNull: false },
    owner_id: { type: DataTypes.UUID, allowNull: false },
    user_id: { type: DataTypes.UUID, allowNull: false },
    created_by: { type: DataTypes.STRING(255), allowNull: false },
    updated_by: { type: DataTypes.STRING(255), allowNull: false },
  },
  {
    sequelize,
    tableName: 'transactions',
    underscored: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
  }
);

export default SalesTransaction;
