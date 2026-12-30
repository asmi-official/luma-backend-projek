import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';
import type SalesOrderItem from '../sales-order-items/model';

/** Nama dan satuan produknya dibaca dari sales_order_items, yang tidak berubah sejak dipesan */
export interface DeliveryOrderItemAttributes {
  id: string;
  delivery_order_id: string;
  sales_order_item_id: string;
  quantity: number;
  /** Stok produk tepat sebelum DO terbit. null = stoknya tidak dipotong: DO lama, produknya sudah dihapus, atau dibuat saat dipesan */
  stock_before: number | null;
  /** Dibuat saat dipesan, jadi yang dipotong bahannya */
  made_to_order: boolean;
  /** Harga modal per produk saat DO terbit. null = modalnya diketik sendiri, atau stoknya tidak dipotong */
  unit_cost: number | null;
  /** Yang diterima customer. null = belum dijawab, atau sama dengan yang dikirim */
  received_quantity: number | null;
  /** Yang kembali ke gudang dalam keadaan baik, dari DO yang diterima kurang atau dibatalkan */
  returned_quantity: number | null;
  owner_id: string;
}

export type DeliveryOrderItemCreationAttributes = Optional<DeliveryOrderItemAttributes, 'id' | 'stock_before' | 'made_to_order' | 'unit_cost' | 'received_quantity' | 'returned_quantity'>;

class DeliveryOrderItem extends Model<DeliveryOrderItemAttributes, DeliveryOrderItemCreationAttributes> implements DeliveryOrderItemAttributes {
  declare id: string;
  declare delivery_order_id: string;
  declare sales_order_item_id: string;
  declare quantity: number;
  declare stock_before: number | null;
  declare made_to_order: boolean;
  declare unit_cost: number | null;
  declare received_quantity: number | null;
  declare returned_quantity: number | null;
  declare owner_id: string;
  declare sales_order_item: Pick<SalesOrderItem, 'id' | 'product_name' | 'unit' | 'pack_unit' | 'pack_size' | 'price'>;

  static associate(models: Record<string, any>): void {
    // foreign key-nya dibuat lewat migration
    DeliveryOrderItem.belongsTo(models['SalesOrderItem'], { foreignKey: 'sales_order_item_id', as: 'sales_order_item', constraints: false });
  }
}

DeliveryOrderItem.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    delivery_order_id: { type: DataTypes.UUID, allowNull: false },
    sales_order_item_id: { type: DataTypes.UUID, allowNull: false },
    quantity: { type: DataTypes.INTEGER, allowNull: false },
    stock_before: { type: DataTypes.INTEGER, allowNull: true },
    made_to_order: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    unit_cost: { type: DataTypes.DECIMAL(14, 2), allowNull: true },
    received_quantity: { type: DataTypes.INTEGER, allowNull: true },
    returned_quantity: { type: DataTypes.INTEGER, allowNull: true },
    owner_id: { type: DataTypes.UUID, allowNull: false },
  },
  { sequelize, tableName: 'delivery_order_items', underscored: true, timestamps: false }
);

export default DeliveryOrderItem;
