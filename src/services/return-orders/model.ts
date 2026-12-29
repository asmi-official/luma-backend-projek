import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';
import type DeliveryOrder from '../delivery-orders/model';
import type PurchaseReceipt from '../purchase-receipts/model';
import type ReturnOrderItem from '../return-order-items/model';

// proposed  → usulan penjual, menunggu persetujuan customer atau supplier
// revising  → customer atau supplier minta diubah, menunggu usulan baru
// open      → resmi: disetujui kedua pihak dan terkunci, barang pengganti atau uangnya belum sampai
// done      → barang penggantinya diterima, atau bukti transfernya disimpan
// cancelled → tidak jadi; jumlahnya bisa di-return lagi
export const RETURN_STATUSES = ['proposed', 'revising', 'open', 'done', 'cancelled'] as const;
export type ReturnOrderStatus = (typeof RETURN_STATUSES)[number];
/** sales = dari customer (DO), purchase = ke supplier (PO) */
export type ReturnType = 'sales' | 'purchase';
/** damaged = barang rusak yang sudah diterima, unfulfilled = barang SO lunas yang tidak bisa dikirim */
export type ReturnKind = 'damaged' | 'unfulfilled';
export type ReturnResolution = 'replacement' | 'refund';

/** Satu langkah tawar-menawar. rest = barang SO yang tetap dikirim menurut usulan itu */
export type ReturnHistoryEntry = { type: 'proposed' | 'change_requested'; at: string; by: string; text: string; rest?: string };

export interface ReturnOrderAttributes {
  id: string;
  return_no: string;
  type: ReturnType;
  kind: ReturnKind;
  status: ReturnOrderStatus;
  resolution: ReturnResolution;
  // sales memakai keduanya, purchase memakai purchase_order_id
  sales_order_id: string | null;
  delivery_order_id: string | null;
  purchase_order_id: string | null;
  reason: string;
  /** Kosong untuk unfulfilled, karena barangnya tidak pernah ada */
  photo_url: string | null;
  history: ReturnHistoryEntry[];
  /** Nama yang menyetujui di pihak customer atau supplier; kosong selama belum resmi */
  approved_by: string | null;
  approved_at: Date | null;
  // terisi kalau persetujuannya dicatat penjual dari chat atau surat, bukan lewat link
  approval_proof_url: string | null;
  approval_recorded_by: string | null;
  /** Uang yang disepakati untuk dikembalikan */
  refund_amount: string | number | null;
  /** Bagian yang memotong tagihan yang belum dibayar. Selebihnya ditransfer */
  offset_amount: string | number;
  /** Mulai mengurangi penjualan; kosong selama SO-nya belum lunas */
  counted_at: Date | null;
  /** Rekening tujuan uang kembalinya, dalam satu teks */
  refund_account: string | null;
  refund_proof_url: string | null;
  /** SO-nya dibayar lewat Midtrans Sandbox, jadi tidak mengurangi penjualan */
  is_test: boolean;
  // nama saat itu, supaya dokumennya tetap terbaca walau akunnya berubah atau dihapus
  issued_by: string;
  finished_at: Date | null;
  finished_by: string | null;
  cancelled_at: Date | null;
  cancelled_by: string | null;
  cancel_reason: string | null;
  /** PDF terakhir terkirim ke WhatsApp customer atau supplier */
  document_sent_at: Date | null;
  /** Isi QR cek keaslian, sengaja bukan id */
  check_code: string;
  company_id: string;
  owner_id: string;
  created_by: string;
  updated_by: string;
}

export type ReturnOrderCreationAttributes = Optional<
  ReturnOrderAttributes,
  | 'offset_amount' | 'counted_at'
  | 'type' | 'kind' | 'photo_url' | 'approved_by' | 'approved_at' | 'approval_proof_url' | 'approval_recorded_by' | 'refund_account' | 'document_sent_at' | 'check_code'
  | 'status' | 'sales_order_id' | 'delivery_order_id' | 'purchase_order_id' | 'refund_amount' | 'refund_proof_url' | 'is_test' | 'finished_at' | 'finished_by' | 'cancelled_at' | 'cancelled_by' | 'cancel_reason'
>;

class ReturnOrder extends Model<ReturnOrderAttributes, ReturnOrderCreationAttributes> implements ReturnOrderAttributes {
  declare id: string;
  declare return_no: string;
  declare type: ReturnType;
  declare kind: ReturnKind;
  declare status: ReturnOrderStatus;
  declare resolution: ReturnResolution;
  declare sales_order_id: string | null;
  declare delivery_order_id: string | null;
  declare purchase_order_id: string | null;
  declare reason: string;
  declare photo_url: string | null;
  declare history: ReturnHistoryEntry[];
  declare approved_by: string | null;
  declare approved_at: Date | null;
  declare approval_proof_url: string | null;
  declare approval_recorded_by: string | null;
  declare refund_amount: string | null;
  declare offset_amount: string;
  declare counted_at: Date | null;
  declare refund_account: string | null;
  declare refund_proof_url: string | null;
  declare is_test: boolean;
  declare issued_by: string;
  declare finished_at: Date | null;
  declare finished_by: string | null;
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
  declare items: ReturnOrderItem[];
  /** DO pengganti, termasuk yang dibatalkan; terbaru dulu */
  declare replacements: DeliveryOrder[];
  /** Barang pengganti yang datang dari supplier, untuk tipe purchase */
  declare receipts: PurchaseReceipt[];

  static associate(models: Record<string, any>): void {
    // foreign key-nya dibuat lewat migration
    ReturnOrder.hasMany(models['ReturnOrderItem'], { foreignKey: 'return_order_id', as: 'items', constraints: false });
    ReturnOrder.hasMany(models['DeliveryOrder'], { foreignKey: 'return_order_id', as: 'replacements', constraints: false });
    ReturnOrder.belongsTo(models['DeliveryOrder'], { foreignKey: 'delivery_order_id', as: 'delivery_order', constraints: false });
    ReturnOrder.belongsTo(models['SalesOrder'], { foreignKey: 'sales_order_id', as: 'sales_order', constraints: false });
    ReturnOrder.belongsTo(models['PurchaseOrder'], { foreignKey: 'purchase_order_id', as: 'purchase_order', constraints: false });
    ReturnOrder.hasMany(models['PurchaseReceipt'], { foreignKey: 'return_order_id', as: 'receipts', constraints: false });
    ReturnOrder.belongsTo(models['Company'], { foreignKey: 'company_id', as: 'company', constraints: false });
  }
}

ReturnOrder.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    return_no: { type: DataTypes.STRING(100), allowNull: false },
    type: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'sales' },
    kind: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'damaged' },
    status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'proposed' },
    resolution: { type: DataTypes.STRING(20), allowNull: false },
    sales_order_id: { type: DataTypes.UUID, allowNull: true },
    delivery_order_id: { type: DataTypes.UUID, allowNull: true },
    purchase_order_id: { type: DataTypes.UUID, allowNull: true },
    reason: { type: DataTypes.STRING(200), allowNull: false },
    photo_url: { type: DataTypes.TEXT, allowNull: true },
    history: { type: DataTypes.JSONB, allowNull: false },
    approved_by: { type: DataTypes.STRING(100), allowNull: true },
    approved_at: { type: DataTypes.DATE, allowNull: true },
    approval_proof_url: { type: DataTypes.TEXT, allowNull: true },
    approval_recorded_by: { type: DataTypes.STRING, allowNull: true },
    refund_amount: { type: DataTypes.DECIMAL(18, 2), allowNull: true },
    offset_amount: { type: DataTypes.DECIMAL(18, 2), allowNull: false, defaultValue: 0 },
    counted_at: { type: DataTypes.DATE, allowNull: true },
    refund_account: { type: DataTypes.STRING(150), allowNull: true },
    refund_proof_url: { type: DataTypes.TEXT, allowNull: true },
    is_test: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    issued_by: { type: DataTypes.STRING, allowNull: false },
    finished_at: { type: DataTypes.DATE, allowNull: true },
    finished_by: { type: DataTypes.STRING, allowNull: true },
    cancelled_at: { type: DataTypes.DATE, allowNull: true },
    cancelled_by: { type: DataTypes.STRING, allowNull: true },
    cancel_reason: { type: DataTypes.STRING(200), allowNull: true },
    document_sent_at: { type: DataTypes.DATE, allowNull: true },
    check_code: { type: DataTypes.UUID, allowNull: false, defaultValue: DataTypes.UUIDV4 },
    company_id: { type: DataTypes.UUID, allowNull: false },
    owner_id: { type: DataTypes.UUID, allowNull: false },
    created_by: { type: DataTypes.STRING, allowNull: false },
    updated_by: { type: DataTypes.STRING, allowNull: false },
  },
  { sequelize, tableName: 'return_orders', underscored: true, createdAt: 'created_at', updatedAt: 'updated_at' }
);

export default ReturnOrder;
