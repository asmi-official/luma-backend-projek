import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';
import type TransactionItem from '../transaction-items/model';

// - pending   : QRIS, nomor VA, atau tagihan e-wallet sudah dibuat, uangnya belum diterima
// - paid      : lunas, stok produk sudah berkurang
// - partial   : DP atau pelunasan Sales Order. Belum penjualan; penjualannya satu transaksi penuh saat SO-nya lunas
// - cancelled : tidak jadi dibayar
// - refunded  : uangnya dikembalikan penuh
export type TransactionStatus = 'pending' | 'paid' | 'partial' | 'cancelled' | 'refunded';

/** Bukti pembayaran dari pihak yang menerima uangnya. Isinya disalin apa adanya dari balasan mereka */
export interface PaymentProof {
  /** TRANSFER = ke rekening cabang, dicocokkan sendiri oleh supplier dengan bukti dari customer */
  provider: 'MIDTRANS' | 'TRANSFER';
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
  /** Khusus TRANSFER: rekening tujuan dan file buktinya */
  account_no?: string;
  proof_url?: string;
  /** Waktu WIB dari Midtrans */
  settlement_time: string | null;
  /** Khusus pesanan pelanggan yang belum dibayar: cara membayarnya, supaya link pesanannya bisa dibuka lagi */
  request?: PaymentInstructions;
}

export interface PaymentInstructions {
  qr_url: string | null;
  /** Membuka aplikasi e-wallet */
  pay_url: string | null;
  expires_at: string;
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
  tax_rate: string | number;   // persen pajak cabang saat dijual
  tax: string | number;
  total: string | number;      // subtotal + tax
  cash_received?: string | number | null; // khusus Tunai; null = tidak dicatat kasir
  paid_at?: Date | null;
  refunded_at?: Date | null;
  refunded_by?: string | null; // user yang membatalkan transaksi lunas, alasannya di status_note
  payment_proof?: PaymentProof | null;
  is_test: boolean;            // dibayar lewat Midtrans Sandbox: tidak memotong stok dan tidak dihitung sebagai penjualan
  shift_id?: string | null;        // cashier_shifts tempat uangnya masuk; kosong = tidak lewat layar Kasir
  refund_shift_id?: string | null; // cashier_shifts yang mengembalikan uangnya
  refund_restocked?: boolean | null; // saat dibatalkan, barangnya masih bisa dijual dan stoknya kembali; kosong = tidak ada stok yang dipotong
  company_id: string;
  owner_id: string;
  user_id: string;             // kasir; Owner untuk pesanan pelanggan dari menu QR
  customer_name?: string | null;  // pemesan dari menu QR; kosong untuk transaksi Kasir
  customer_phone?: string | null; // nomor WhatsApp-nya, 08xx
  invoice_sent_at?: Date | null;  // invoice terkirim otomatis lewat WhatsApp ke pelanggan
  invoice_error?: string | null;  // alasan invoice otomatisnya gagal
  delivered_at?: Date | null;     // pesanan menu QR sudah sampai ke pelanggan; kosong = masih di Order Customer
  sales_order_id?: string | null; // pembayaran Sales Order: tidak memotong stok, dipantau di menu Sales Order
  return_order_id?: string | null; // return yang membatalkannya: penjualannya dikurangi di tanggal uang kembali, bukan dihapus dari tanggal lunas
  created_at?: Date;
  created_by: string;
  updated_at?: Date;
  updated_by: string;
}

export interface TransactionCreationAttributes
  extends Optional<TransactionAttributes, 'id' | 'status_note' | 'cash_received' | 'paid_at' | 'refunded_at' | 'refunded_by' | 'shift_id' | 'refund_shift_id' | 'refund_restocked' | 'payment_proof' | 'is_test' | 'customer_name' | 'customer_phone' | 'invoice_sent_at' | 'invoice_error' | 'delivered_at' | 'sales_order_id' | 'return_order_id'> {}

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
  declare tax_rate: string;
  declare tax: string;
  declare total: string;
  declare cash_received: string | null;
  declare paid_at: Date | null;
  declare refunded_at: Date | null;
  declare refunded_by: string | null;
  declare payment_proof: PaymentProof | null;
  declare is_test: boolean;
  declare shift_id: string | null;
  declare refund_shift_id: string | null;
  declare refund_restocked: boolean | null;
  declare company_id: string;
  declare owner_id: string;
  declare user_id: string;
  declare customer_name: string | null;
  declare customer_phone: string | null;
  declare invoice_sent_at: Date | null;
  declare invoice_error: string | null;
  declare delivered_at: Date | null;
  declare sales_order_id: string | null;
  declare return_order_id: string | null;
  declare created_at: Date;
  declare items: TransactionItem[];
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
    SalesTransaction.belongsTo(models['User'], { foreignKey: 'refunded_by', as: 'refunder', constraints: false });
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
    tax_rate: { type: DataTypes.DECIMAL(5, 2), allowNull: false, defaultValue: 0 },
    tax: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    total: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    cash_received: { type: DataTypes.DECIMAL(14, 2), allowNull: true },
    paid_at: { type: DataTypes.DATE, allowNull: true },
    refunded_at: { type: DataTypes.DATE, allowNull: true },
    refunded_by: { type: DataTypes.UUID, allowNull: true },
    payment_proof: { type: DataTypes.JSONB, allowNull: true },
    is_test: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    shift_id: { type: DataTypes.UUID, allowNull: true },
    refund_shift_id: { type: DataTypes.UUID, allowNull: true },
    refund_restocked: { type: DataTypes.BOOLEAN, allowNull: true },
    company_id: { type: DataTypes.UUID, allowNull: false },
    owner_id: { type: DataTypes.UUID, allowNull: false },
    user_id: { type: DataTypes.UUID, allowNull: false },
    customer_name: { type: DataTypes.STRING(100), allowNull: true },
    customer_phone: { type: DataTypes.STRING(20), allowNull: true },
    invoice_sent_at: { type: DataTypes.DATE, allowNull: true },
    invoice_error: { type: DataTypes.STRING(255), allowNull: true },
    delivered_at: { type: DataTypes.DATE, allowNull: true },
    sales_order_id: { type: DataTypes.UUID, allowNull: true },
    return_order_id: { type: DataTypes.UUID, allowNull: true },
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
