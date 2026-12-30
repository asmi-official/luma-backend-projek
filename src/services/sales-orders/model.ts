import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';
import type SalesOrderItem from '../sales-order-items/model';
import type SalesOrderTransfer from '../sales-order-transfers/model';
import type DeliveryOrder from '../delivery-orders/model';
import type { BalanceDue, PaymentTerm, PaymentTerms } from '../payment-terms/terms';
import type ReturnOrder from '../return-orders/model';

// waiting   → menunggu supplier
// confirmed → diterima supplier atau dibuat admin, menunggu dibayar penuh, DP-nya, atau persetujuan Tempo
// paid      → boleh dikerjakan: lunas, DP-nya masuk, atau Tempo-nya disetujui. Lunas atau belum dilihat dari paid_at
// sent      → semua barangnya sudah diterima lewat Delivery Order; yang belum lunas masih punya tagihan
// rejected  → ditolak supplier, alasannya di reject_reason
// cancelled → dibatalkan sesudah diterima atau uangnya dikembalikan, alasannya di reject_reason
export const SALES_ORDER_STATUSES = ['waiting', 'confirmed', 'paid', 'sent', 'rejected', 'cancelled'] as const;
export type SalesOrderStatus = (typeof SALES_ORDER_STATUSES)[number];

/** Yang membatalkan sesudah ada uang masuk; menentukan DP-nya kembali atau hangus */
export type CancelledSide = 'customer' | 'seller';
export type DueChange = { from: string; to: string; reason: string; by: string; at: string };

export interface SalesOrderAttributes extends PaymentTerms {
  id: string;
  so_no: string;
  status: SalesOrderStatus;
  buyer_id: string | null;       // users.id pembeli; kosong = dibuat admin untuk customer tanpa akun
  buyer_name: string;            // nama usaha pembeli
  contact_name: string;
  contact_phone: string;
  address: string | null;
  customer_po_no: string | null; // nomor PO milik pembeli (CPO)
  note: string | null;
  total: string | number;
  confirmed_at: Date | null;
  confirmed_by: string | null;           // nama penerbit invoice; kosong di SO lama
  rejected_at: Date | null;
  reject_reason: string | null;
  deposit_refundable: boolean;           // customer batal: DP kembali, atau hangus
  approved_at: Date | null;              // customer menyetujui syarat DP atau Tempo
  approved_by: string | null;
  change_request: string | null;         // syarat yang diminta customer diubah; kosong lagi sesudah syaratnya diganti
  change_requested_at: Date | null;
  started_at: Date | null;               // mulai boleh dikerjakan; awal hitungan "Harus siap"
  due_date: string | null;               // YYYY-MM-DD; terisi saat semua barang diterima
  due_history: DueChange[];
  last_reminded_on: string | null;
  credit_amount: string | number;        // potongan tagihan dari return
  discount_amount: string | number;      // potongan dari bonus PO yang dibagikan; total sudah dikurangi ini
  balance_amount: string | number;       // saldo credit note customer yang dipakai; total sudah dikurangi ini
  note_amount: string | number;          // credit note yang disetujui untuk SO ini, supaya uang return memakai harga sesudah dipotong
  deposit_forfeited: string | number | null; // DP yang hangus, atau uang yang sudah masuk dari tagihan tidak tertagih
  cancelled_side: CancelledSide | null;
  ship_override_at: Date | null;         // Owner mengizinkan kirim walau customer punya tagihan telat
  ship_override_by: string | null;
  ship_override_reason: string | null;
  written_off_at: Date | null;           // Owner menyatakan tagihannya tidak bisa ditagih
  written_off_by: string | null;
  written_off_reason: string | null;
  paid_at: Date | null;
  sent_at: Date | null;
  cancelled_at: Date | null;
  transfer_proof_url: string | null;     // bukti transfer terakhir dari customer
  transfer_proof_at: Date | null;
  transfer_reject_reason: string | null; // terisi = buktinya tidak sesuai, menunggu bukti baru
  invoice_sent_at: Date | null;          // invoice PDF terakhir yang terkirim lewat WhatsApp
  invoice_error: string | null;          // alasan pengiriman terakhirnya gagal
  is_test: boolean;                      // dibayar lewat Midtrans Sandbox: tidak menyentuh stok dan Pengeluaran
  refund_due: string | number | null;    // uang customer yang harus dikembalikan: kelebihan transfer, atau transfer SO yang batal
  refund_proof_url: string | null;
  refunded_at: Date | null;
  refunded_by: string | null;
  check_code: string;                    // isi QR cek keaslian, sengaja bukan id
  company_id: string;
  owner_id: string;
  created_by: string;
  updated_by: string;
  created_at?: Date;
  updated_at?: Date;
}

export type SalesOrderCreationAttributes = Optional<
  SalesOrderAttributes,
  | 'id' | 'status' | 'confirmed_at' | 'confirmed_by' | 'check_code' | 'rejected_at' | 'reject_reason' | 'paid_at' | 'sent_at' | 'cancelled_at'
  | 'transfer_proof_url' | 'transfer_proof_at' | 'transfer_reject_reason' | 'invoice_sent_at' | 'invoice_error'
  | 'payment_term' | 'deposit_amount' | 'balance_due' | 'tempo_days' | 'deposit_refundable' | 'approved_at' | 'approved_by' | 'change_request' | 'change_requested_at'
  | 'started_at' | 'due_date' | 'due_history' | 'last_reminded_on' | 'credit_amount' | 'discount_amount' | 'balance_amount' | 'note_amount' | 'deposit_forfeited' | 'cancelled_side' | 'ship_override_at' | 'ship_override_by'
  | 'ship_override_reason' | 'written_off_at' | 'written_off_by' | 'written_off_reason'
  | 'is_test' | 'refund_due' | 'refund_proof_url' | 'refunded_at' | 'refunded_by'
>;

class SalesOrder extends Model<SalesOrderAttributes, SalesOrderCreationAttributes> implements SalesOrderAttributes {
  declare id: string;
  declare so_no: string;
  declare status: SalesOrderStatus;
  declare buyer_id: string | null;
  declare buyer_name: string;
  declare contact_name: string;
  declare contact_phone: string;
  declare address: string | null;
  declare customer_po_no: string | null;
  declare note: string | null;
  declare total: string;
  declare confirmed_at: Date | null;
  declare confirmed_by: string | null;
  declare rejected_at: Date | null;
  declare reject_reason: string | null;
  declare payment_term: PaymentTerm;
  declare deposit_amount: string | null;
  declare balance_due: BalanceDue | null;
  declare tempo_days: number | null;
  declare deposit_refundable: boolean;
  declare approved_at: Date | null;
  declare approved_by: string | null;
  declare change_request: string | null;
  declare change_requested_at: Date | null;
  declare started_at: Date | null;
  declare due_date: string | null;
  declare due_history: DueChange[];
  declare last_reminded_on: string | null;
  declare credit_amount: string;
  declare discount_amount: string;
  declare balance_amount: string;
  declare note_amount: string;
  declare deposit_forfeited: string | null;
  declare cancelled_side: CancelledSide | null;
  declare ship_override_at: Date | null;
  declare ship_override_by: string | null;
  declare ship_override_reason: string | null;
  declare written_off_at: Date | null;
  declare written_off_by: string | null;
  declare written_off_reason: string | null;
  declare paid_at: Date | null;
  declare sent_at: Date | null;
  declare cancelled_at: Date | null;
  declare transfer_proof_url: string | null;
  declare transfer_proof_at: Date | null;
  declare transfer_reject_reason: string | null;
  declare invoice_sent_at: Date | null;
  declare invoice_error: string | null;
  declare is_test: boolean;
  declare refund_due: string | null;
  declare refund_proof_url: string | null;
  declare refunded_at: Date | null;
  declare refunded_by: string | null;
  declare check_code: string;
  declare company_id: string;
  declare owner_id: string;
  declare created_by: string;
  declare updated_by: string;
  declare created_at: Date;
  declare updated_at: Date;
  declare items: SalesOrderItem[];
  declare deliveries: DeliveryOrder[];
  /** Termasuk yang dibatalkan; terbaru dulu */
  declare returns: ReturnOrder[];
  declare transfers: SalesOrderTransfer[];

  static associate(models: Record<string, any>): void {
    // foreign key-nya dibuat lewat migration
    SalesOrder.hasMany(models['SalesOrderItem'], { foreignKey: 'sales_order_id', as: 'items', constraints: false });
    SalesOrder.hasMany(models['DeliveryOrder'], { foreignKey: 'sales_order_id', as: 'deliveries', constraints: false });
    SalesOrder.hasMany(models['ReturnOrder'], { foreignKey: 'sales_order_id', as: 'returns', constraints: false });
    SalesOrder.hasMany(models['SalesOrderTransfer'], { foreignKey: 'sales_order_id', as: 'transfers', constraints: false });
    SalesOrder.belongsTo(models['Company'], { foreignKey: 'company_id', as: 'company', constraints: false });
  }
}

SalesOrder.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    so_no: { type: DataTypes.STRING(100), allowNull: false },
    status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'waiting' },
    buyer_id: { type: DataTypes.UUID, allowNull: true },
    buyer_name: { type: DataTypes.STRING(150), allowNull: false },
    contact_name: { type: DataTypes.STRING(100), allowNull: false },
    contact_phone: { type: DataTypes.STRING(20), allowNull: false },
    address: { type: DataTypes.STRING(500), allowNull: true },
    customer_po_no: { type: DataTypes.STRING(100), allowNull: true },
    note: { type: DataTypes.STRING(500), allowNull: true },
    total: { type: DataTypes.DECIMAL(18, 2), allowNull: false },
    confirmed_at: { type: DataTypes.DATE, allowNull: true },
    confirmed_by: { type: DataTypes.STRING, allowNull: true },
    rejected_at: { type: DataTypes.DATE, allowNull: true },
    reject_reason: { type: DataTypes.STRING(200), allowNull: true },
    payment_term: { type: DataTypes.STRING(10), allowNull: false, defaultValue: 'full' },
    deposit_amount: { type: DataTypes.DECIMAL(18, 2), allowNull: true },
    balance_due: { type: DataTypes.STRING(20), allowNull: true },
    tempo_days: { type: DataTypes.INTEGER, allowNull: true },
    deposit_refundable: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    approved_at: { type: DataTypes.DATE, allowNull: true },
    approved_by: { type: DataTypes.STRING(100), allowNull: true },
    change_request: { type: DataTypes.STRING(500), allowNull: true },
    change_requested_at: { type: DataTypes.DATE, allowNull: true },
    started_at: { type: DataTypes.DATE, allowNull: true },
    due_date: { type: DataTypes.DATEONLY, allowNull: true },
    due_history: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
    last_reminded_on: { type: DataTypes.DATEONLY, allowNull: true },
    credit_amount: { type: DataTypes.DECIMAL(18, 2), allowNull: false, defaultValue: 0 },
    discount_amount: { type: DataTypes.DECIMAL(18, 2), allowNull: false, defaultValue: 0 },
    balance_amount: { type: DataTypes.DECIMAL(18, 2), allowNull: false, defaultValue: 0 },
    note_amount: { type: DataTypes.DECIMAL(18, 2), allowNull: false, defaultValue: 0 },
    deposit_forfeited: { type: DataTypes.DECIMAL(18, 2), allowNull: true },
    cancelled_side: { type: DataTypes.STRING(10), allowNull: true },
    ship_override_at: { type: DataTypes.DATE, allowNull: true },
    ship_override_by: { type: DataTypes.STRING, allowNull: true },
    ship_override_reason: { type: DataTypes.STRING(200), allowNull: true },
    written_off_at: { type: DataTypes.DATE, allowNull: true },
    written_off_by: { type: DataTypes.STRING, allowNull: true },
    written_off_reason: { type: DataTypes.STRING(200), allowNull: true },
    paid_at: { type: DataTypes.DATE, allowNull: true },
    sent_at: { type: DataTypes.DATE, allowNull: true },
    cancelled_at: { type: DataTypes.DATE, allowNull: true },
    transfer_proof_url: { type: DataTypes.TEXT, allowNull: true },
    transfer_proof_at: { type: DataTypes.DATE, allowNull: true },
    transfer_reject_reason: { type: DataTypes.STRING(200), allowNull: true },
    invoice_sent_at: { type: DataTypes.DATE, allowNull: true },
    invoice_error: { type: DataTypes.STRING(255), allowNull: true },
    is_test: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    refund_due: { type: DataTypes.DECIMAL(18, 2), allowNull: true },
    refund_proof_url: { type: DataTypes.TEXT, allowNull: true },
    refunded_at: { type: DataTypes.DATE, allowNull: true },
    refunded_by: { type: DataTypes.STRING, allowNull: true },
    check_code: { type: DataTypes.UUID, allowNull: false, defaultValue: DataTypes.UUIDV4 },
    company_id: { type: DataTypes.UUID, allowNull: false },
    owner_id: { type: DataTypes.UUID, allowNull: false },
    created_by: { type: DataTypes.STRING, allowNull: false },
    updated_by: { type: DataTypes.STRING, allowNull: false },
  },
  { sequelize, tableName: 'sales_orders', underscored: true, createdAt: 'created_at', updatedAt: 'updated_at' }
);

export default SalesOrder;
