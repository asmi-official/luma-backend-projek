import { DataTypes, Model, Optional, type OrderItem } from 'sequelize';
import sequelize from '../../databases';
import { readPrice } from '../../utils/pack';

// nama, satuan, harga, dan lama pengerjaan disalin saat dipesan, jadi SO tidak ikut berubah saat produknya diedit
export interface SalesOrderItemAttributes {
  id: string;
  sales_order_id: string;
  /** Kosong hanya untuk barang gratis yang bukan produk */
  product_id: string | null;
  /** Barang gratis dari bahan Inventory. Kosong bersama product_id = stoknya tidak dicatat */
  material_name?: string | null;
  product_name: string;
  unit: string;
  /** Terisi kalau dibeli per satuan besar. quantity dan price tetap per `unit` */
  pack_unit?: string | null;
  pack_size?: number | null;
  quantity: number;
  price: string | number;
  /** Harga sebelum potongan promo; kosong kalau barisnya tidak dipotong */
  normal_price?: string | number | null;
  /** Barang gratis dari promo, harganya 0 */
  is_bonus?: boolean;
  lead_time_days: number | null;
  owner_id: string;
}

/** Satu produk bisa dua baris; yang per satuan besar di atas satuan lepasnya */
export const SALES_ORDER_ITEM_ORDER: OrderItem[] = [['is_bonus', 'ASC'], ['product_name', 'ASC'], ['pack_size', 'ASC'], ['id', 'ASC']];

export type SalesOrderItemCreationAttributes = Optional<SalesOrderItemAttributes, 'id'>;

class SalesOrderItem extends Model<SalesOrderItemAttributes, SalesOrderItemCreationAttributes> implements SalesOrderItemAttributes {
  declare id: string;
  declare sales_order_id: string;
  declare product_id: string | null;
  declare material_name: string | null;
  declare product_name: string;
  declare unit: string;
  declare pack_unit: string | null;
  declare pack_size: number | null;
  declare quantity: number;
  declare price: string;
  declare normal_price: string | null;
  declare is_bonus: boolean;
  declare lead_time_days: number | null;
  declare owner_id: string;
}

SalesOrderItem.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    sales_order_id: { type: DataTypes.UUID, allowNull: false },
    product_id: { type: DataTypes.UUID, allowNull: true },
    material_name: { type: DataTypes.STRING(255), allowNull: true },
    product_name: { type: DataTypes.STRING(255), allowNull: false },
    unit: { type: DataTypes.STRING(100), allowNull: false },
    pack_unit: { type: DataTypes.STRING(50), allowNull: true },
    pack_size: { type: DataTypes.INTEGER, allowNull: true },
    quantity: { type: DataTypes.INTEGER, allowNull: false },
    price: {
      type: DataTypes.DECIMAL,
      allowNull: false,
      get() {
        return readPrice(this.getDataValue('price'));
      },
    },
    normal_price: {
      type: DataTypes.DECIMAL,
      allowNull: true,
      get() {
        const value = this.getDataValue('normal_price');
        return value === null || value === undefined ? null : readPrice(value);
      },
    },
    is_bonus: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    lead_time_days: { type: DataTypes.INTEGER, allowNull: true },
    owner_id: { type: DataTypes.UUID, allowNull: false },
  },
  { sequelize, tableName: 'sales_order_items', underscored: true, timestamps: false }
);

export default SalesOrderItem;
