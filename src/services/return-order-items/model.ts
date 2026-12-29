import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';
import type SalesOrderItem from '../sales-order-items/model';

/** Nama, satuan, dan harga produknya dibaca dari sales_order_items, yang tidak berubah sejak dipesan */
export interface ReturnOrderItemAttributes {
  id: string;
  return_order_id: string;
  sales_order_item_id: string;
  quantity: number;
  /** Bagian produk ini dari uang yang dikembalikan; terisi saat return uang kembali selesai */
  refund_amount: string | number | null;
  owner_id: string;
}

export type ReturnOrderItemCreationAttributes = Optional<ReturnOrderItemAttributes, 'id' | 'refund_amount'>;

class ReturnOrderItem extends Model<ReturnOrderItemAttributes, ReturnOrderItemCreationAttributes> implements ReturnOrderItemAttributes {
  declare id: string;
  declare return_order_id: string;
  declare sales_order_item_id: string;
  declare quantity: number;
  declare refund_amount: string | null;
  declare owner_id: string;
  declare sales_order_item: Pick<SalesOrderItem, 'id' | 'product_name' | 'unit' | 'price'>;

  static associate(models: Record<string, any>): void {
    // foreign key-nya dibuat lewat migration
    ReturnOrderItem.belongsTo(models['SalesOrderItem'], { foreignKey: 'sales_order_item_id', as: 'sales_order_item', constraints: false });
  }
}

ReturnOrderItem.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    return_order_id: { type: DataTypes.UUID, allowNull: false },
    sales_order_item_id: { type: DataTypes.UUID, allowNull: false },
    quantity: { type: DataTypes.INTEGER, allowNull: false },
    refund_amount: { type: DataTypes.DECIMAL(18, 2), allowNull: true },
    owner_id: { type: DataTypes.UUID, allowNull: false },
  },
  { sequelize, tableName: 'return_order_items', underscored: true, timestamps: false }
);

export default ReturnOrderItem;
