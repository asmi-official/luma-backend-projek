import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';
import type PurchaseOrderItem from '../purchase-order-items/model';
import type SalesOrderItem from '../sales-order-items/model';

/** Nama, satuan, dan harganya dibaca dari baris SO atau PO-nya, yang tidak berubah sejak dipesan */
export interface ReturnOrderItemAttributes {
  id: string;
  return_order_id: string;
  // salah satu terisi, menurut tipe return-nya
  sales_order_item_id: string | null;
  purchase_order_item_id: string | null;
  quantity: number;
  /** Bagian produk ini dari uang yang dikembalikan; terisi saat return uang kembali selesai */
  refund_amount: string | number | null;
  owner_id: string;
}

export type ReturnOrderItemCreationAttributes = Optional<ReturnOrderItemAttributes, 'id' | 'refund_amount' | 'sales_order_item_id' | 'purchase_order_item_id'>;

class ReturnOrderItem extends Model<ReturnOrderItemAttributes, ReturnOrderItemCreationAttributes> implements ReturnOrderItemAttributes {
  declare id: string;
  declare return_order_id: string;
  declare sales_order_item_id: string | null;
  declare purchase_order_item_id: string | null;
  declare quantity: number;
  declare refund_amount: string | null;
  declare owner_id: string;
  declare sales_order_item: Pick<SalesOrderItem, 'id' | 'product_id' | 'material_name' | 'product_name' | 'unit' | 'pack_unit' | 'pack_size' | 'price'>;
  declare purchase_order_item: Pick<PurchaseOrderItem, 'id' | 'name' | 'unit' | 'pack_unit' | 'pack_size' | 'price'>;

  static associate(models: Record<string, any>): void {
    // foreign key-nya dibuat lewat migration
    ReturnOrderItem.belongsTo(models['SalesOrderItem'], { foreignKey: 'sales_order_item_id', as: 'sales_order_item', constraints: false });
    ReturnOrderItem.belongsTo(models['PurchaseOrderItem'], { foreignKey: 'purchase_order_item_id', as: 'purchase_order_item', constraints: false });
  }
}

ReturnOrderItem.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    return_order_id: { type: DataTypes.UUID, allowNull: false },
    sales_order_item_id: { type: DataTypes.UUID, allowNull: true },
    purchase_order_item_id: { type: DataTypes.UUID, allowNull: true },
    // bahan dari supplier bisa 1,5 kg. DECIMAL dibaca dari postgres sebagai string
    quantity: {
      type: DataTypes.DECIMAL(12, 2),
      allowNull: false,
      get() {
        return Number(this.getDataValue('quantity'));
      },
    },
    refund_amount: { type: DataTypes.DECIMAL(18, 2), allowNull: true },
    owner_id: { type: DataTypes.UUID, allowNull: false },
  },
  { sequelize, tableName: 'return_order_items', underscored: true, timestamps: false }
);

export default ReturnOrderItem;
