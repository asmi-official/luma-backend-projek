import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';
import type DeliveryOrderItem from '../delivery-order-items/model';

// shipping  → surat jalan dibuat, barang dibawa ke customer
// received  → foto surat jalan yang ditandatangani sudah diunggah
// cancelled → tidak jadi dikirim, jumlahnya kembali menjadi sisa SO
export type DeliveryOrderStatus = 'shipping' | 'received' | 'cancelled';

export interface DeliveryOrderAttributes {
  id: string;
  do_no: string;
  status: DeliveryOrderStatus;
  sales_order_id: string;
  recipient_name: string;
  sender_name: string | null;
  address: string;
  receipt_url: string | null;
  received_at: Date | null;
  cancelled_at: Date | null;
  company_id: string;
  owner_id: string;
  created_by: string;
  updated_by: string;
}

export type DeliveryOrderCreationAttributes = Optional<DeliveryOrderAttributes, 'status' | 'receipt_url' | 'received_at' | 'cancelled_at'>;

class DeliveryOrder extends Model<DeliveryOrderAttributes, DeliveryOrderCreationAttributes> implements DeliveryOrderAttributes {
  declare id: string;
  declare do_no: string;
  declare status: DeliveryOrderStatus;
  declare sales_order_id: string;
  declare recipient_name: string;
  declare sender_name: string | null;
  declare address: string;
  declare receipt_url: string | null;
  declare received_at: Date | null;
  declare cancelled_at: Date | null;
  declare company_id: string;
  declare owner_id: string;
  declare created_by: string;
  declare updated_by: string;
  declare created_at: Date;
  declare updated_at: Date;
  declare items: DeliveryOrderItem[];

  static associate(models: Record<string, any>): void {
    // foreign key-nya dibuat lewat migration
    DeliveryOrder.hasMany(models['DeliveryOrderItem'], { foreignKey: 'delivery_order_id', as: 'items', constraints: false });
  }
}

DeliveryOrder.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    do_no: { type: DataTypes.STRING(100), allowNull: false },
    status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'shipping' },
    sales_order_id: { type: DataTypes.UUID, allowNull: false },
    recipient_name: { type: DataTypes.STRING(100), allowNull: false },
    sender_name: { type: DataTypes.STRING(100), allowNull: true },
    address: { type: DataTypes.STRING(500), allowNull: false },
    receipt_url: { type: DataTypes.TEXT, allowNull: true },
    received_at: { type: DataTypes.DATE, allowNull: true },
    cancelled_at: { type: DataTypes.DATE, allowNull: true },
    company_id: { type: DataTypes.UUID, allowNull: false },
    owner_id: { type: DataTypes.UUID, allowNull: false },
    created_by: { type: DataTypes.STRING, allowNull: false },
    updated_by: { type: DataTypes.STRING, allowNull: false },
  },
  { sequelize, tableName: 'delivery_orders', underscored: true, createdAt: 'created_at', updatedAt: 'updated_at' }
);

export default DeliveryOrder;
