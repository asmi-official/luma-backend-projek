import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';

// satu baris = satu stok masuk (belanja); produk yang memakainya ada di inventory_items
export interface InventoryAttributes {
  id: string;
  company_id: string;      // cabang/pusat tempat barangnya disimpan
  name: string;            // nama barang, mis. Beras
  unit_id: string;         // satuan stock & remaining_stock, menunjuk flex_params UNIT
  stock: number;           // jumlah yang dibeli
  remaining_stock: number; // sisa dari stock
  /** Satuan besar saat dibeli, misalnya karton isi 48. stock tetap dalam unit_id */
  pack_unit?: string | null;
  pack_size?: number | null;
  unit_cost: number | null;  // harga beli per 1 satuan stoknya, null = belum diisi
  notes?: string | null;
  user_id: string;
  owner_id: string;
  created_at?: Date;
  created_by: string;
  updated_at?: Date;
  updated_by: string;
  deleted_at?: Date | null;
  deleted_by?: string | null;
}

export interface InventoryCreationAttributes
  extends Optional<
    InventoryAttributes,
    'id' | 'unit_cost' | 'notes' | 'deleted_at' | 'deleted_by'
  > {}

class Inventory
  extends Model<InventoryAttributes, InventoryCreationAttributes>
  implements InventoryAttributes
{
  declare id: string;
  declare company_id: string;
  declare name: string;
  declare unit_id: string;
  declare remaining_stock: number;
  declare stock: number;
  declare pack_unit: string | null;
  declare pack_size: number | null;
  declare unit_cost: number | null;
  declare notes: string | null;
  declare user_id: string;
  declare owner_id: string;
  declare created_at: Date;
  declare created_by: string;
  declare updated_at: Date;
  declare updated_by: string;
  declare deleted_at: Date | null;
  declare deleted_by: string | null;

  // dipanggil loader di databases/index.ts setelah semua model ter-import.
  // model diakses lewat parameter `models`, bukan import, supaya tidak circular
  static associate(models: Record<string, any>): void {
    // constraints: false → asosiasi hanya untuk include/query,
    // foreign key dikelola lewat migration
    Inventory.belongsTo(models['Company'], {
      foreignKey: 'company_id',
      targetKey: 'id',
      as: 'company',
      constraints: false,
    });

    Inventory.belongsTo(models['FlexParam'], {
      foreignKey: 'unit_id',
      targetKey: 'id',
      as: 'unit',
      constraints: false,
    });

    Inventory.hasMany(models['InventoryItem'], {
      foreignKey: 'inventory_id',
      as: 'items',
      constraints: false,
    });
  }
}

Inventory.init(
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
    },
    company_id: {
      type: DataTypes.UUID,
      allowNull: false,
      validate: {
        notNull: { msg: 'Company ID wajib diisi' },
        isUUID: { args: 4, msg: 'Company ID harus berupa UUID valid' },
      },
    },
    name: {
      type: DataTypes.STRING(255),
      allowNull: false,
    },
    unit_id: {
      type: DataTypes.UUID,
      allowNull: false,
    },
    remaining_stock: {
      type: DataTypes.DECIMAL(18, 6),
      allowNull: false,
      // DECIMAL dibaca dari postgres sebagai string
      get() {
        return Number(this.getDataValue('remaining_stock'));
      },
    },
    stock: {
      type: DataTypes.DECIMAL(18, 6),
      allowNull: false,
      defaultValue: 0,
      // DECIMAL dibaca dari postgres sebagai string
      get() {
        return Number(this.getDataValue('stock'));
      },
      validate: {
        notNull: { msg: 'Jumlah stok wajib diisi' },
        isDecimal: { msg: 'Jumlah stok harus berupa angka' },
        min: { args: [0], msg: 'Jumlah stok tidak boleh negatif' },
      },
    },
    pack_unit: { type: DataTypes.STRING(50), allowNull: true },
    pack_size: {
      type: DataTypes.DECIMAL(12, 2),
      allowNull: true,
      // DECIMAL dibaca dari postgres sebagai string
      get() {
        const value = this.getDataValue('pack_size');
        return value ? Number(value) : null;
      },
    },
    unit_cost: {
      type: DataTypes.DECIMAL(20, 6),
      allowNull: true,
      // DECIMAL dibaca dari postgres sebagai string
      get() {
        const value = this.getDataValue('unit_cost');
        return value === null || value === undefined ? null : Number(value);
      },
    },
    notes: {
      type: DataTypes.TEXT,
      allowNull: true,
      defaultValue: null,
    },
    user_id: {
      type: DataTypes.UUID,
      allowNull: false,
      validate: {
        notNull: { msg: 'User ID wajib diisi' },
        isUUID: { args: 4, msg: 'User ID harus berupa UUID valid' },
      },
    },
    owner_id: {
      type: DataTypes.UUID,
      allowNull: false,
      validate: {
        notNull: { msg: 'Owner ID wajib diisi' },
        isUUID: { args: 4, msg: 'Owner ID harus berupa UUID valid' },
      },
    },
    created_by: {
      type: DataTypes.STRING(255),
      allowNull: false,
      validate: {
        notNull: { msg: 'Created by wajib diisi' },
        notEmpty: { msg: 'Created by tidak boleh kosong' },
      },
    },
    updated_by: {
      type: DataTypes.STRING(255),
      allowNull: false,
      validate: {
        notNull: { msg: 'Updated by wajib diisi' },
        notEmpty: { msg: 'Updated by tidak boleh kosong' },
      },
    },
    deleted_by: {
      type: DataTypes.STRING(255),
      allowNull: true,
      defaultValue: null,
    },
  },
  {
    sequelize,
    tableName: 'inventories',
    underscored: true,
    paranoid: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    deletedAt: 'deleted_at',
    indexes: [
      { name: 'inventories_owner_name_idx', fields: ['owner_id', 'name', 'created_at'] },
      { name: 'inventories_company_idx', fields: ['company_id'] },
    ],
  }
);

export default Inventory;
