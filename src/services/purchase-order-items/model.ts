import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';

/** Produk yang memakai bahan ini dan takaran per 1 produk, seperti di inventory_items */
export interface MaterialUsage {
  product_id: string;
  quantity: number;
  unit_id: string;
}

export interface PurchaseOrderItemAttributes {
  id: string;
  purchase_order_id: string;
  name: string;
  unit_id: string;
  /** Nama satuan saat terbit */
  unit: string;
  /** Terisi kalau dibeli per satuan besar. quantity dan price tetap per `unit` */
  pack_unit?: string | null;
  pack_size?: number | null;
  quantity: number;
  price: number;
  /** Bonus dari supplier, harganya 0. Ditunggu datangnya seperti barang lain, tetapi tidak ditagih */
  is_bonus: boolean;
  /** Disimpan di sini karena bahan baru belum ada di Inventory sampai barangnya datang */
  products: MaterialUsage[];
  owner_id: string;
}

export type PurchaseOrderItemCreationAttributes = Optional<PurchaseOrderItemAttributes, 'id' | 'is_bonus'>;

class PurchaseOrderItem extends Model<PurchaseOrderItemAttributes, PurchaseOrderItemCreationAttributes> implements PurchaseOrderItemAttributes {
  declare id: string;
  declare purchase_order_id: string;
  declare name: string;
  declare unit_id: string;
  declare unit: string;
  declare pack_unit: string | null;
  declare pack_size: number | null;
  declare quantity: number;
  declare price: number;
  declare is_bonus: boolean;
  declare products: MaterialUsage[];
  declare owner_id: string;
}

PurchaseOrderItem.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    purchase_order_id: { type: DataTypes.UUID, allowNull: false },
    name: { type: DataTypes.STRING(255), allowNull: false },
    unit_id: { type: DataTypes.UUID, allowNull: false },
    unit: { type: DataTypes.STRING(100), allowNull: false },
    pack_unit: { type: DataTypes.STRING(50), allowNull: true },
    pack_size: {
      type: DataTypes.DECIMAL(12, 2),
      allowNull: true,
      get() {
        const value = this.getDataValue('pack_size');
        return value ? Number(value) : null;
      },
    },
    // DECIMAL dibaca dari postgres sebagai string
    quantity: {
      type: DataTypes.DECIMAL(12, 2),
      allowNull: false,
      get() {
        return Number(this.getDataValue('quantity'));
      },
    },
    price: {
      type: DataTypes.DECIMAL,
      allowNull: false,
      get() {
        return Number(this.getDataValue('price'));
      },
    },
    is_bonus: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    products: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
    owner_id: { type: DataTypes.UUID, allowNull: false },
  },
  { sequelize, tableName: 'purchase_order_items', underscored: true, timestamps: false }
);

export default PurchaseOrderItem;
