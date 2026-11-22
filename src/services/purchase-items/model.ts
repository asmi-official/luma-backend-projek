import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';

// rincian barang per dokumen pembelian — log pencatatan belanja operasional
// dan kebutuhan perusahaan. 1 dokumen purchases punya banyak baris di sini.
export interface PurchaseItemAttributes {
  id: string;
  purchase_id: string;
  // nama barang ditulis bebas: belanja bisa berupa barang yang belum
  // terdaftar sebagai produk (mis. gula aren, gelas cup)
  item_name: string;
  product_id?: string | null;   // terisi kalau barangnya memang produk terdaftar
  quantity: string;             // DECIMAL → string, mendukung 1.5 kg
  unit: string;                 // satuan: kg, pak, pcs, dll
  unit_price: string;           // harga per satuan
  subtotal: string;             // quantity x unit_price, dihitung server
  company_id: string;
  user_id: string;
  owner_id: string;
  created_at?: Date;
  created_by: string;
  updated_at?: Date;
  updated_by: string;
  deleted_at?: Date | null;
  deleted_by?: string | null;
}

export interface PurchaseItemCreationAttributes
  extends Optional<
    PurchaseItemAttributes,
    'id' | 'product_id' | 'subtotal' | 'deleted_at' | 'deleted_by'
  > {}

class PurchaseItem
  extends Model<PurchaseItemAttributes, PurchaseItemCreationAttributes>
  implements PurchaseItemAttributes
{
  declare id: string;
  declare purchase_id: string;
  declare item_name: string;
  declare product_id: string | null;
  declare quantity: string;
  declare unit: string;
  declare unit_price: string;
  declare subtotal: string;
  declare company_id: string;
  declare user_id: string;
  declare owner_id: string;
  declare created_at: Date;
  declare created_by: string;
  declare updated_at: Date;
  declare updated_by: string;
  declare deleted_at: Date | null;
  declare deleted_by: string | null;

  static associate(models: Record<string, any>): void {
    PurchaseItem.belongsTo(models['Purchase'], {
      foreignKey: 'purchase_id',
      targetKey: 'id',
      as: 'purchase',
      constraints: false,
    });

    PurchaseItem.belongsTo(models['Product'], {
      foreignKey: 'product_id',
      targetKey: 'id',
      as: 'product',
      constraints: false,
    });
  }
}

PurchaseItem.init(
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
    },
    purchase_id: {
      type: DataTypes.UUID,
      allowNull: false,
      validate: {
        notNull: { msg: 'Purchase ID wajib diisi' },
        isUUID: { args: 4, msg: 'Purchase ID harus berupa UUID valid' },
      },
    },
    item_name: {
      type: DataTypes.STRING(255),
      allowNull: false,
      validate: {
        notNull: { msg: 'Nama barang wajib diisi' },
        notEmpty: { msg: 'Nama barang tidak boleh kosong' },
      },
    },
    // null = barang bebas yang tidak terdaftar sebagai produk.
    // kalau terisi, stok produk ini yang bertambah saat pembelian Selesai
    product_id: {
      type: DataTypes.UUID,
      allowNull: true,
      defaultValue: null,
      validate: {
        isUUID: { args: 4, msg: 'Product ID harus berupa UUID valid' },
      },
    },
    // DECIMAL, bukan INTEGER: belanja bisa 1.5 kg atau 0.5 liter
    quantity: {
      type: DataTypes.DECIMAL(12, 2),
      allowNull: false,
      defaultValue: 0,
      validate: {
        notNull: { msg: 'Jumlah wajib diisi' },
        min: { args: [0], msg: 'Jumlah tidak boleh negatif' },
      },
    },
    unit: {
      type: DataTypes.STRING(50),
      allowNull: false,
      validate: {
        notNull: { msg: 'Satuan wajib diisi' },
        notEmpty: { msg: 'Satuan tidak boleh kosong' },
      },
    },
    unit_price: {
      type: DataTypes.DECIMAL(14, 2),
      allowNull: false,
      defaultValue: 0,
      validate: {
        notNull: { msg: 'Harga satuan wajib diisi' },
        min: { args: [0], msg: 'Harga satuan tidak boleh negatif' },
      },
    },
    // dihitung server dari quantity x unit_price, bukan dikirim client
    subtotal: {
      type: DataTypes.DECIMAL(14, 2),
      allowNull: false,
      defaultValue: 0,
      validate: {
        min: { args: [0], msg: 'Subtotal tidak boleh negatif' },
      },
    },
    // diikutkan dari header supaya laporan per cabang tidak perlu join
    company_id: {
      type: DataTypes.UUID,
      allowNull: false,
      validate: {
        notNull: { msg: 'Company ID wajib diisi' },
        isUUID: { args: 4, msg: 'Company ID harus berupa UUID valid' },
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
    tableName: 'purchase_items',
    underscored: true,
    paranoid: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    deletedAt: 'deleted_at',
    indexes: [
      { name: 'purchase_items_purchase_idx', fields: ['purchase_id'] },
      { name: 'purchase_items_owner_product_idx', fields: ['owner_id', 'product_id'] },
    ],
  }
);

export default PurchaseItem;
