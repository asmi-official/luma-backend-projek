import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';

// waiting   → menunggu supplier
// confirmed → diterima supplier
// rejected  → ditolak supplier, alasannya di reject_reason
export const SALES_ORDER_STATUSES = ['waiting', 'confirmed', 'rejected'] as const;
export type SalesOrderStatus = (typeof SALES_ORDER_STATUSES)[number];

export interface SalesOrderAttributes {
  id: string;
  so_no: string;
  status: SalesOrderStatus;
  buyer_id: string;              // users.id pembeli
  buyer_name: string;            // nama usaha pembeli
  contact_name: string;
  contact_phone: string;
  address: string;
  customer_po_no: string | null; // nomor PO milik pembeli (CPO)
  note: string | null;
  total: string | number;
  confirmed_at: Date | null;
  rejected_at: Date | null;
  reject_reason: string | null;
  company_id: string;
  owner_id: string;
  created_by: string;
  updated_by: string;
  created_at?: Date;
  updated_at?: Date;
}

export type SalesOrderCreationAttributes = Optional<
  SalesOrderAttributes,
  'id' | 'status' | 'confirmed_at' | 'rejected_at' | 'reject_reason'
>;

class SalesOrder extends Model<SalesOrderAttributes, SalesOrderCreationAttributes> implements SalesOrderAttributes {
  declare id: string;
  declare so_no: string;
  declare status: SalesOrderStatus;
  declare buyer_id: string;
  declare buyer_name: string;
  declare contact_name: string;
  declare contact_phone: string;
  declare address: string;
  declare customer_po_no: string | null;
  declare note: string | null;
  declare total: string;
  declare confirmed_at: Date | null;
  declare rejected_at: Date | null;
  declare reject_reason: string | null;
  declare company_id: string;
  declare owner_id: string;
  declare created_by: string;
  declare updated_by: string;
  declare created_at: Date;
  declare updated_at: Date;

  static associate(models: Record<string, any>): void {
    // foreign key-nya dibuat lewat migration
    SalesOrder.hasMany(models['SalesOrderItem'], { foreignKey: 'sales_order_id', as: 'items', constraints: false });
    SalesOrder.belongsTo(models['Company'], { foreignKey: 'company_id', as: 'company', constraints: false });
  }
}

SalesOrder.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    so_no: { type: DataTypes.STRING(100), allowNull: false },
    status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'waiting' },
    buyer_id: { type: DataTypes.UUID, allowNull: false },
    buyer_name: { type: DataTypes.STRING(150), allowNull: false },
    contact_name: { type: DataTypes.STRING(100), allowNull: false },
    contact_phone: { type: DataTypes.STRING(20), allowNull: false },
    address: { type: DataTypes.STRING(500), allowNull: false },
    customer_po_no: { type: DataTypes.STRING(100), allowNull: true },
    note: { type: DataTypes.STRING(500), allowNull: true },
    total: { type: DataTypes.DECIMAL(18, 2), allowNull: false },
    confirmed_at: { type: DataTypes.DATE, allowNull: true },
    rejected_at: { type: DataTypes.DATE, allowNull: true },
    reject_reason: { type: DataTypes.STRING(200), allowNull: true },
    company_id: { type: DataTypes.UUID, allowNull: false },
    owner_id: { type: DataTypes.UUID, allowNull: false },
    created_by: { type: DataTypes.STRING, allowNull: false },
    updated_by: { type: DataTypes.STRING, allowNull: false },
  },
  { sequelize, tableName: 'sales_orders', underscored: true, createdAt: 'created_at', updatedAt: 'updated_at' }
);

export default SalesOrder;
