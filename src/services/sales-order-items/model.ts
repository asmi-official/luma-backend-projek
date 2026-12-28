import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';

// nama, satuan, harga, dan lama pengerjaan disalin saat dipesan, jadi SO tidak ikut berubah saat produknya diedit
export interface SalesOrderItemAttributes {
  id: string;
  sales_order_id: string;
  product_id: string;
  product_name: string;
  unit: string;
  quantity: number;
  price: string | number;
  lead_time_days: number | null;
  owner_id: string;
}

export type SalesOrderItemCreationAttributes = Optional<SalesOrderItemAttributes, 'id'>;

class SalesOrderItem extends Model<SalesOrderItemAttributes, SalesOrderItemCreationAttributes> implements SalesOrderItemAttributes {
  declare id: string;
  declare sales_order_id: string;
  declare product_id: string;
  declare product_name: string;
  declare unit: string;
  declare quantity: number;
  declare price: string;
  declare lead_time_days: number | null;
  declare owner_id: string;
}

SalesOrderItem.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    sales_order_id: { type: DataTypes.UUID, allowNull: false },
    product_id: { type: DataTypes.UUID, allowNull: false },
    product_name: { type: DataTypes.STRING(255), allowNull: false },
    unit: { type: DataTypes.STRING(100), allowNull: false },
    quantity: { type: DataTypes.INTEGER, allowNull: false },
    price: { type: DataTypes.DECIMAL(12, 2), allowNull: false },
    lead_time_days: { type: DataTypes.INTEGER, allowNull: true },
    owner_id: { type: DataTypes.UUID, allowNull: false },
  },
  { sequelize, tableName: 'sales_order_items', underscored: true, timestamps: false }
);

export default SalesOrderItem;
