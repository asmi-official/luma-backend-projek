import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';

// status dokumen penyesuaian:
// - Draft   : masih bisa diubah
// - Selesai : sudah difinalisasi, tidak bisa diubah lagi
export type StatusDocument = 'Draft' | 'Selesai';

export const STATUS_DOCUMENTS: StatusDocument[] = ['Draft', 'Selesai'];

export interface InventoryAttributes {
  id: string;
  company_id: string;      // cabang/pusat tempat penyesuaian terjadi
  product_id: string;
  type_of_adjustment: string;   // nilainya ditentukan frontend
  stock: number;           // jumlah penyesuaian, selalu positif
  reason: string;
  notes?: string | null;
  status_document: StatusDocument;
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
    'id' | 'notes' | 'status_document' | 'deleted_at' | 'deleted_by'
  > {}

class Inventory
  extends Model<InventoryAttributes, InventoryCreationAttributes>
  implements InventoryAttributes
{
  declare id: string;
  declare company_id: string;
  declare product_id: string;
  declare type_of_adjustment: string;
  declare stock: number;
  declare reason: string;
  declare notes: string | null;
  declare status_document: StatusDocument;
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
    Inventory.belongsTo(models['Product'], {
      foreignKey: 'product_id',
      targetKey: 'id',
      as: 'product',
      constraints: false,
    });

    Inventory.belongsTo(models['Company'], {
      foreignKey: 'company_id',
      targetKey: 'id',
      as: 'company',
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
    product_id: {
      type: DataTypes.UUID,
      allowNull: false,
      validate: {
        notNull: { msg: 'Product ID wajib diisi' },
        isUUID: { args: 4, msg: 'Product ID harus berupa UUID valid' },
      },
    },
    // nilai bebas, ditentukan frontend — backend hanya memastikan tidak kosong
    type_of_adjustment: {
      type: DataTypes.STRING(50),
      allowNull: false,
      validate: {
        notNull: { msg: 'Tipe penyesuaian wajib diisi' },
        notEmpty: { msg: 'Tipe penyesuaian tidak boleh kosong' },
      },
    },
    stock: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 0,
      validate: {
        notNull: { msg: 'Jumlah stok wajib diisi' },
        isInt: { msg: 'Jumlah stok harus berupa angka bulat' },
        min: { args: [0], msg: 'Jumlah stok tidak boleh negatif' },
      },
    },
    reason: {
      type: DataTypes.STRING(255),
      allowNull: false,
      validate: {
        notNull: { msg: 'Alasan wajib diisi' },
        notEmpty: { msg: 'Alasan tidak boleh kosong' },
      },
    },
    notes: {
      type: DataTypes.TEXT,
      allowNull: true,
      defaultValue: null,
    },
    // pakai STRING + isIn, bukan ENUM: menambah nilai ENUM baru lewat
    // sync({ alter: true }) sering gagal di postgres
    status_document: {
      type: DataTypes.STRING(20),
      allowNull: false,
      defaultValue: 'Draft',
      validate: {
        notNull: { msg: 'Status dokumen wajib diisi' },
        isIn: {
          args: [STATUS_DOCUMENTS],
          msg: `Status dokumen harus salah satu dari: ${STATUS_DOCUMENTS.join(', ')}`,
        },
      },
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
      // riwayat penyesuaian selalu dibaca per owner, per produk, atau per cabang —
      // nama index ditulis manual & pendek supaya tidak kena batas 63 karakter postgres
      { name: 'inventories_owner_product_idx', fields: ['owner_id', 'product_id'] },
      { name: 'inventories_company_idx', fields: ['company_id'] },
    ],
  }
);

export default Inventory;
