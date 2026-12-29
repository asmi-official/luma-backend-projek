import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';
import type DeliveryOrder from '../delivery-orders/model';
import type PurchaseReceipt from '../purchase-receipts/model';
import type ReturnOrderItem from '../return-order-items/model';

// open      → sudah disepakati, barang pengganti atau uangnya belum sampai
// done      → barang penggantinya diterima, atau bukti transfernya disimpan
// cancelled → tidak jadi; jumlahnya bisa di-return lagi
export const RETURN_STATUSES = ['open', 'done', 'cancelled'] as const;
export type ReturnOrderStatus = (typeof RETURN_STATUSES)[number];
/** sales = dari customer (DO), purchase = ke supplier (PO) */
export type ReturnType = 'sales' | 'purchase';
export type ReturnResolution = 'replacement' | 'refund';

export interface ReturnOrderAttributes {
  id: string;
  return_no: string;
  type: ReturnType;
  status: ReturnOrderStatus;
  resolution: ReturnResolution;
  // sales memakai keduanya, purchase memakai purchase_order_id
  sales_order_id: string | null;
  delivery_order_id: string | null;
  purchase_order_id: string | null;
  reason: string;
  photo_url: string;
  /** Nama yang menyetujui di pihak customer atau supplier */
  approved_by: string;
  refund_amount: string | number | null;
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
  company_id: string;
  owner_id: string;
  created_by: string;
  updated_by: string;
}

export type ReturnOrderCreationAttributes = Optional<
  ReturnOrderAttributes,
  'type' | 'status' | 'sales_order_id' | 'delivery_order_id' | 'purchase_order_id' | 'refund_amount' | 'refund_proof_url' | 'is_test' | 'finished_at' | 'finished_by' | 'cancelled_at' | 'cancelled_by' | 'cancel_reason'
>;

class ReturnOrder extends Model<ReturnOrderAttributes, ReturnOrderCreationAttributes> implements ReturnOrderAttributes {
  declare id: string;
  declare return_no: string;
  declare type: ReturnType;
  declare status: ReturnOrderStatus;
  declare resolution: ReturnResolution;
  declare sales_order_id: string | null;
  declare delivery_order_id: string | null;
  declare purchase_order_id: string | null;
  declare reason: string;
  declare photo_url: string;
  declare approved_by: string;
  declare refund_amount: string | null;
  declare refund_proof_url: string | null;
  declare is_test: boolean;
  declare issued_by: string;
  declare finished_at: Date | null;
  declare finished_by: string | null;
  declare cancelled_at: Date | null;
  declare cancelled_by: string | null;
  declare cancel_reason: string | null;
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
    status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'open' },
    resolution: { type: DataTypes.STRING(20), allowNull: false },
    sales_order_id: { type: DataTypes.UUID, allowNull: true },
    delivery_order_id: { type: DataTypes.UUID, allowNull: true },
    purchase_order_id: { type: DataTypes.UUID, allowNull: true },
    reason: { type: DataTypes.STRING(200), allowNull: false },
    photo_url: { type: DataTypes.TEXT, allowNull: false },
    approved_by: { type: DataTypes.STRING(100), allowNull: false },
    refund_amount: { type: DataTypes.DECIMAL(18, 2), allowNull: true },
    refund_proof_url: { type: DataTypes.TEXT, allowNull: true },
    is_test: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    issued_by: { type: DataTypes.STRING, allowNull: false },
    finished_at: { type: DataTypes.DATE, allowNull: true },
    finished_by: { type: DataTypes.STRING, allowNull: true },
    cancelled_at: { type: DataTypes.DATE, allowNull: true },
    cancelled_by: { type: DataTypes.STRING, allowNull: true },
    cancel_reason: { type: DataTypes.STRING(200), allowNull: true },
    company_id: { type: DataTypes.UUID, allowNull: false },
    owner_id: { type: DataTypes.UUID, allowNull: false },
    created_by: { type: DataTypes.STRING, allowNull: false },
    updated_by: { type: DataTypes.STRING, allowNull: false },
  },
  { sequelize, tableName: 'return_orders', underscored: true, createdAt: 'created_at', updatedAt: 'updated_at' }
);

export default ReturnOrder;
