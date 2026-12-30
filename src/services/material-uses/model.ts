import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';

/**
 * Bahan yang terpakai, satu baris per stok masuk, untuk satu produksi, transaksi, atau DO (salah satu saja yang terisi).
 * Nama dan satuannya disalin, supaya riwayatnya tetap terbaca.
 */
export interface MaterialUseAttributes {
  id: string;
  inventory_id: string;
  name: string;
  unit: string;
  quantity: number;
  /** Harga per satuannya saat dipakai. null = belum diisi */
  unit_cost: number | null;
  production_id: string | null;
  transaction_id: string | null;
  delivery_order_id: string | null;
  /** Dikirim apa adanya sebagai barang gratis baris SO ini. Kosong = dipakai membuat produk */
  sales_order_item_id: string | null;
  /** Terisi kalau batal dipakai, jadi bahannya sudah kembali ke Inventory */
  returned_at: Date | null;
  owner_id: string;
}

export type MaterialUseCreationAttributes = Optional<
  MaterialUseAttributes,
  'id' | 'unit_cost' | 'production_id' | 'transaction_id' | 'delivery_order_id' | 'sales_order_item_id' | 'returned_at'
>;

class MaterialUse extends Model<MaterialUseAttributes, MaterialUseCreationAttributes> implements MaterialUseAttributes {
  declare id: string;
  declare inventory_id: string;
  declare name: string;
  declare unit: string;
  declare quantity: number;
  declare unit_cost: number | null;
  declare production_id: string | null;
  declare transaction_id: string | null;
  declare delivery_order_id: string | null;
  declare sales_order_item_id: string | null;
  declare returned_at: Date | null;
  declare owner_id: string;
  declare created_at: Date;
}

MaterialUse.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    inventory_id: { type: DataTypes.UUID, allowNull: false },
    name: { type: DataTypes.STRING, allowNull: false },
    unit: { type: DataTypes.STRING(100), allowNull: false },
    // DECIMAL dibaca dari postgres sebagai string
    quantity: {
      type: DataTypes.DECIMAL(18, 6),
      allowNull: false,
      get() {
        return Number(this.getDataValue('quantity'));
      },
    },
    unit_cost: {
      type: DataTypes.DECIMAL(20, 6),
      allowNull: true,
      get() {
        const value = this.getDataValue('unit_cost');
        return value === null || value === undefined ? null : Number(value);
      },
    },
    production_id: { type: DataTypes.UUID, allowNull: true },
    transaction_id: { type: DataTypes.UUID, allowNull: true },
    delivery_order_id: { type: DataTypes.UUID, allowNull: true },
    sales_order_item_id: { type: DataTypes.UUID, allowNull: true },
    returned_at: { type: DataTypes.DATE, allowNull: true },
    owner_id: { type: DataTypes.UUID, allowNull: false },
  },
  { sequelize, tableName: 'material_uses', underscored: true, createdAt: 'created_at', updatedAt: false }
);

export default MaterialUse;
