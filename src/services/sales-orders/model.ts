import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';
import type SalesOrderItem from '../sales-order-items/model';
import type SalesOrderTransfer from '../sales-order-transfers/model';
import type DeliveryOrder from '../delivery-orders/model';
import type ReturnOrder from '../return-orders/model';

// waiting   → menunggu supplier
// confirmed → diterima supplier atau dibuat admin, menunggu dibayar penuh
// paid      → lunas, sedang dikerjakan
// sent      → semua barangnya sudah diterima lewat Delivery Order
// rejected  → ditolak supplier, alasannya di reject_reason
// cancelled → dibatalkan sesudah diterima atau uangnya dikembalikan, alasannya di reject_reason
export const SALES_ORDER_STATUSES = ['waiting', 'confirmed', 'paid', 'sent', 'rejected', 'cancelled'] as const;
export type SalesOrderStatus = (typeof SALES_ORDER_STATUSES)[number];

export interface SalesOrderAttributes {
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

/** Bukti transfer yang belum dijawab supplier */
export const isTransferToCheck = ({ status, transfer_proof_url, transfer_reject_reason }: SalesOrder): boolean =>
  status === 'confirmed' && transfer_proof_url !== null && transfer_reject_reason === null;

/** Yang harus dibayar. Midtrans tidak menerima sen, jadi dibulatkan ke rupiah */
export const payableTotal = ({ total }: Pick<SalesOrderAttributes, 'total'>): number => Math.round(Number(total));

export const transferredAmount = ({ transfers }: Pick<SalesOrder, 'transfers'>): number => transfers.reduce((sum, { amount }) => sum + Number(amount), 0);

export default SalesOrder;
