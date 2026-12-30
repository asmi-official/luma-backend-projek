import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';
import type { BalanceDue, PaymentTerm, PaymentTerms } from '../payment-terms/terms';
import type BonusShare from '../bonus-shares/model';
import type Company from '../company/model';
import type PurchaseOrderItem from '../purchase-order-items/model';
import type PurchaseReceipt from '../purchase-receipts/model';
import type PurchasePayment from '../purchase-payments/model';
import type Purchase from '../purchases/model';

// ordered   → terbit, belum ada barang yang datang
// partial   → sebagian barang sudah datang
// received  → semua barang datang, atau sisanya diputuskan tidak dikirim (closed_at)
// cancelled → batal sebelum ada barang yang datang
// Pembayaran terpisah dari status ini, karena boleh sebelum atau sesudah barangnya datang.
export const PURCHASE_ORDER_STATUSES = ['ordered', 'partial', 'received', 'cancelled'] as const;
export type PurchaseOrderStatus = (typeof PURCHASE_ORDER_STATUSES)[number];

export interface PurchaseOrderAttributes extends PaymentTerms {
  id: string;
  po_no: string;
  status: PurchaseOrderStatus;
  supplier_id: string;
  // data supplier disalin saat terbit, jadi PO tidak ikut berubah saat supplier diedit
  supplier_name: string;
  supplier_contact: string;
  supplier_phone: string;
  supplier_address: string;
  bank_name: string;
  bank_account_no: string;
  bank_account_name: string;
  delivery_address: string;
  /** 'YYYY-MM-DD' */
  needed_date: string;
  note: string | null;
  /** Sudah dikurangi discount_amount */
  total: number;
  /** Potongan harga dari supplier */
  discount_amount: string | number;
  // nama saat itu, supaya dokumennya tetap terbaca walau akunnya berubah atau dihapus
  issued_by: string;
  /** PDF terakhir terkirim ke WhatsApp supplier; null = belum pernah berhasil */
  sent_at: Date | null;
  /** Kode di QR. Berbeda dari id, yang membuka halaman persetujuan supplier */
  check_code: string;
  /** Supplier menekan Saya Setuju; null = belum resmi, tetapi barangnya tetap bisa diterima */
  approved_at: Date | null;
  approved_by: string | null;
  /** Permintaan terakhir supplier; tidak berlaku lagi sesudah ia setuju */
  change_requested_at: Date | null;
  change_requested_by: string | null;
  change_request: string | null;
  /** Terisi saat lunas */
  paid_at: Date | null;
  paid_by: string | null;
  /** Bertambah di setiap pembayaran: DP, lalu pelunasannya */
  paid_amount: number | null;
  /** YYYY-MM-DD; terisi saat semua barang datang */
  due_date: string | null;
  last_reminded_on: string | null;
  /** Potongan hutang dari return */
  credit_amount: string | number;
  /** Barang lengkap, atau sisanya diputuskan tidak dikirim */
  received_at: Date | null;
  /** Terisi kalau sisa barangnya tidak jadi dikirim */
  closed_at: Date | null;
  closed_by: string | null;
  close_reason: string | null;
  cancelled_at: Date | null;
  cancelled_by: string | null;
  cancel_reason: string | null;
  company_id: string;
  owner_id: string;
  created_by: string;
  updated_by: string;
}

export type PurchaseOrderCreationAttributes = Optional<
  PurchaseOrderAttributes,
  | 'status'
  | 'payment_term'
  | 'deposit_amount'
  | 'balance_due'
  | 'tempo_days'
  | 'due_date'
  | 'discount_amount'
  | 'last_reminded_on'
  | 'credit_amount'
  | 'sent_at'
  | 'check_code'
  | 'approved_at'
  | 'approved_by'
  | 'change_requested_at'
  | 'change_requested_by'
  | 'change_request'
  | 'paid_at'
  | 'paid_by'
  | 'paid_amount'
  | 'received_at'
  | 'closed_at'
  | 'closed_by'
  | 'close_reason'
  | 'cancelled_at'
  | 'cancelled_by'
  | 'cancel_reason'
>;

class PurchaseOrder extends Model<PurchaseOrderAttributes, PurchaseOrderCreationAttributes> implements PurchaseOrderAttributes {
  declare id: string;
  declare po_no: string;
  declare status: PurchaseOrderStatus;
  declare supplier_id: string;
  declare supplier_name: string;
  declare supplier_contact: string;
  declare supplier_phone: string;
  declare supplier_address: string;
  declare bank_name: string;
  declare bank_account_no: string;
  declare bank_account_name: string;
  declare delivery_address: string;
  declare needed_date: string;
  declare note: string | null;
  declare total: number;
  declare discount_amount: string;
  declare issued_by: string;
  declare sent_at: Date | null;
  declare check_code: string;
  declare approved_at: Date | null;
  declare approved_by: string | null;
  declare change_requested_at: Date | null;
  declare change_requested_by: string | null;
  declare change_request: string | null;
  declare payment_term: PaymentTerm;
  declare deposit_amount: string | null;
  declare balance_due: BalanceDue | null;
  declare tempo_days: number | null;
  declare due_date: string | null;
  declare last_reminded_on: string | null;
  declare credit_amount: string;
  declare paid_at: Date | null;
  declare paid_by: string | null;
  declare paid_amount: number | null;
  declare received_at: Date | null;
  declare closed_at: Date | null;
  declare closed_by: string | null;
  declare close_reason: string | null;
  declare cancelled_at: Date | null;
  declare cancelled_by: string | null;
  declare cancel_reason: string | null;
  declare company_id: string;
  declare owner_id: string;
  declare created_by: string;
  declare updated_by: string;
  declare created_at: Date;
  declare updated_at: Date;
  declare company: Pick<Company, 'id' | 'company_name' | 'address' | 'phone'>;
  declare items: PurchaseOrderItem[];
  /** Terlama dulu, termasuk barang pengganti return */
  declare receipts: PurchaseReceipt[];
  /** Pembayaran dan uang kembali di menu Pengeluaran */
  declare expenses: Purchase[];
  /** Bukti tiap pembayaran dan jawaban supplier, terlama dulu */
  declare payments: PurchasePayment[];
  /** Bonus dan potongan yang dibagikan ke customer, termasuk yang sudah ditarik */
  declare shares: BonusShare[];

  static associate(models: Record<string, any>): void {
    // foreign key-nya dibuat lewat migration
    PurchaseOrder.hasMany(models['PurchaseOrderItem'], { foreignKey: 'purchase_order_id', as: 'items', constraints: false });
    PurchaseOrder.hasMany(models['PurchaseReceipt'], { foreignKey: 'purchase_order_id', as: 'receipts', constraints: false });
    PurchaseOrder.hasMany(models['Purchase'], { foreignKey: 'purchase_order_id', as: 'expenses', constraints: false });
    PurchaseOrder.hasMany(models['PurchasePayment'], { foreignKey: 'purchase_order_id', as: 'payments', constraints: false });
    PurchaseOrder.hasMany(models['BonusShare'], { foreignKey: 'purchase_order_id', as: 'shares', constraints: false });
    PurchaseOrder.belongsTo(models['Company'], { foreignKey: 'company_id', as: 'company', constraints: false });
  }
}

PurchaseOrder.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    po_no: { type: DataTypes.STRING(100), allowNull: false },
    status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'ordered' },
    supplier_id: { type: DataTypes.UUID, allowNull: false },
    supplier_name: { type: DataTypes.STRING, allowNull: false },
    supplier_contact: { type: DataTypes.STRING(150), allowNull: false },
    supplier_phone: { type: DataTypes.STRING(50), allowNull: false },
    supplier_address: { type: DataTypes.TEXT, allowNull: false },
    bank_name: { type: DataTypes.STRING(100), allowNull: false },
    bank_account_no: { type: DataTypes.STRING(50), allowNull: false },
    bank_account_name: { type: DataTypes.STRING(150), allowNull: false },
    delivery_address: { type: DataTypes.TEXT, allowNull: false },
    needed_date: { type: DataTypes.DATEONLY, allowNull: false },
    note: { type: DataTypes.STRING(500), allowNull: true },
    total: {
      type: DataTypes.DECIMAL(14, 2),
      allowNull: false,
      get() {
        return Number(this.getDataValue('total'));
      },
    },
    discount_amount: { type: DataTypes.DECIMAL(18, 2), allowNull: false, defaultValue: 0 },
    issued_by: { type: DataTypes.STRING, allowNull: false },
    sent_at: { type: DataTypes.DATE, allowNull: true },
    check_code: { type: DataTypes.UUID, allowNull: false, defaultValue: DataTypes.UUIDV4 },
    approved_at: { type: DataTypes.DATE, allowNull: true },
    approved_by: { type: DataTypes.STRING(100), allowNull: true },
    change_requested_at: { type: DataTypes.DATE, allowNull: true },
    change_requested_by: { type: DataTypes.STRING(100), allowNull: true },
    change_request: { type: DataTypes.STRING(500), allowNull: true },
    payment_term: { type: DataTypes.STRING(10), allowNull: false, defaultValue: 'full' },
    deposit_amount: { type: DataTypes.DECIMAL(18, 2), allowNull: true },
    balance_due: { type: DataTypes.STRING(20), allowNull: true },
    tempo_days: { type: DataTypes.INTEGER, allowNull: true },
    due_date: { type: DataTypes.DATEONLY, allowNull: true },
    last_reminded_on: { type: DataTypes.DATEONLY, allowNull: true },
    credit_amount: { type: DataTypes.DECIMAL(18, 2), allowNull: false, defaultValue: 0 },
    paid_at: { type: DataTypes.DATE, allowNull: true },
    paid_by: { type: DataTypes.STRING, allowNull: true },
    paid_amount: {
      type: DataTypes.DECIMAL(14, 2),
      allowNull: true,
      get() {
        const value = this.getDataValue('paid_amount');
        return value === null || value === undefined ? null : Number(value);
      },
    },
    received_at: { type: DataTypes.DATE, allowNull: true },
    closed_at: { type: DataTypes.DATE, allowNull: true },
    closed_by: { type: DataTypes.STRING, allowNull: true },
    close_reason: { type: DataTypes.STRING(200), allowNull: true },
    cancelled_at: { type: DataTypes.DATE, allowNull: true },
    cancelled_by: { type: DataTypes.STRING, allowNull: true },
    cancel_reason: { type: DataTypes.STRING(200), allowNull: true },
    company_id: { type: DataTypes.UUID, allowNull: false },
    owner_id: { type: DataTypes.UUID, allowNull: false },
    created_by: { type: DataTypes.STRING, allowNull: false },
    updated_by: { type: DataTypes.STRING, allowNull: false },
  },
  { sequelize, tableName: 'purchase_orders', underscored: true, createdAt: 'created_at', updatedAt: 'updated_at' }
);

export default PurchaseOrder;
