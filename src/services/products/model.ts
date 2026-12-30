import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';

/** Stok segini ke bawah dianggap menipis, sama dengan batas warna merah di halaman Produk */
export const LOW_STOCK_LIMIT = 10;

export interface ProductAttributes {
  id: string;
  sku: string;
  name: string;
  category: string;
  category_id?: string | null;
  unit: string;
  cost_price: number;
  auto_cost: boolean | null;        // true = cost_price dihitung dari bahan, null = belum pernah dipilih
  extra_cost: number;               // biaya selain bahan per 1 produk, hanya untuk yang otomatis
  sell_price: number;
  stock: number;
  made_to_order: boolean;           // dibuat saat dipesan: yang terpotong bahannya, `stock` tidak dipakai
  bulk_price?: string | number | null;   // harga partai untuk pesanan usaha lain (DECIMAL → string)
  /** Satuan besar, misalnya karton isi 24. Stok dan min_order tetap dalam `unit` */
  pack_unit?: string | null;
  pack_size?: number | null;
  pack_price?: string | number | null;   // harga partai per satuan besar; bulk_price kosong = dijual per satuan besar saja
  min_order?: number | null;
  lead_time_days?: number | null;
  description?: string | null;
  /** Koreksi stok terakhir yang diketik di form Produk */
  stock_correction_reason?: string | null;
  stock_corrected_at?: Date | null;
  stock_corrected_by?: string | null;
  promo_id?: string | null;         // FK ke promos, null = produk tidak sedang berpromo
  promo_discount?: string | null;   // nilai diskon promo untuk produk ini (DECIMAL → string)
  active: boolean;
  photo_id?: string | null;
  photo_url?: string | null;
  user_id: string;
  owner_id: string;
  company_id?: string | null;
  source_product_id?: string | null;   // khusus hasil salin ke cabang lain: produk paling awal
  missing_materials?: string[];
  unpriced_materials?: string[] | null;
  created_at?: Date;
  created_by: string;
  updated_at?: Date;
  updated_by: string;
  deleted_at?: Date | null;
  deleted_by?: string | null;
}

export interface ProductCreationAttributes
  extends Optional<
    ProductAttributes,
    | 'id'
    | 'category_id'
    | 'made_to_order'
    | 'auto_cost'
    | 'extra_cost'
    | 'bulk_price'
    | 'pack_unit'
    | 'pack_size'
    | 'pack_price'
    | 'min_order'
    | 'lead_time_days'
    | 'description'
    | 'stock_correction_reason'
    | 'stock_corrected_at'
    | 'stock_corrected_by'
    | 'promo_id'
    | 'promo_discount'
    | 'active'
    | 'photo_id'
    | 'photo_url'
    | 'company_id'
    | 'source_product_id'
    | 'deleted_at'
    | 'deleted_by'
  > {}

class Product extends Model<ProductAttributes, ProductCreationAttributes> implements ProductAttributes {
  declare id: string;
  declare sku: string;
  declare name: string;
  declare category: string;
  declare category_id: string | null;
  declare unit: string;
  declare cost_price: number;
  declare auto_cost: boolean | null;
  declare extra_cost: number;
  declare sell_price: number;
  declare stock: number;
  declare made_to_order: boolean;
  /** Hanya untuk yang dibuat saat dipesan: bahan yang habis. Diisi di makeable.ts, tidak disimpan */
  declare missing_materials?: string[];
  /** Hanya untuk yang modalnya otomatis. Diisi di costing.ts, tidak disimpan */
  declare unpriced_materials?: string[] | null;
  declare bulk_price: string | null;
  declare pack_unit: string | null;
  declare pack_size: number | null;
  declare pack_price: string | null;
  declare min_order: number | null;
  declare lead_time_days: number | null;
  declare description: string | null;
  declare stock_correction_reason: string | null;
  declare stock_corrected_at: Date | null;
  declare stock_corrected_by: string | null;
  declare promo_id: string | null;
  declare promo_discount: string | null;
  declare active: boolean;
  declare photo_id: string | null;
  declare photo_url: string | null;
  declare user_id: string;
  declare owner_id: string;
  declare company_id: string | null;
  declare source_product_id: string | null;
  declare created_at: Date;
  declare created_by: string;
  declare updated_at: Date;
  declare updated_by: string;
  declare deleted_at: Date | null;
  declare deleted_by: string | null;

  // dipanggil loader di databases/index.ts setelah semua model ter-import.
  // model diakses lewat parameter `models`, bukan import, supaya tidak circular
  static associate(models: Record<string, any>): void {
    // constraints: false → asosiasi hanya dipakai untuk include/query,
    // foreign key-nya dikelola manual di DB (lihat catatan di promos/model.ts)
    Product.belongsTo(models['Promo'], {
      foreignKey: 'promo_id',
      targetKey: 'id',
      as: 'promo',
      constraints: false,
    });
  }
}

Product.init(
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
    },
    sku: {
      type: DataTypes.STRING(100),
      allowNull: false,
      defaultValue: '',
    },
    name: {
      type: DataTypes.STRING(255),
      allowNull: false,
      defaultValue: '',
      validate: {
        notNull: { msg: 'Nama produk wajib diisi' },
        notEmpty: { msg: 'Nama produk tidak boleh kosong' },
      },
    },
    category: {
      type: DataTypes.STRING(100),
      allowNull: false,
      defaultValue: '',
      validate: {
        notNull: { msg: 'Kategori wajib diisi' },
        notEmpty: { msg: 'Kategori tidak boleh kosong' },
      },
    },
    // referensi ke row flex_params kategori produk.
    // nullable karena kolom `category` (string) masih dipakai dan data lama belum punya id-nya
    category_id: {
      type: DataTypes.UUID,
      allowNull: true,
      defaultValue: null,
      validate: {
        isUUID: { args: 4, msg: 'Category ID harus berupa UUID valid' },
      },
    },
    unit: {
      type: DataTypes.STRING(50),
      allowNull: false,
      defaultValue: '',
      validate: {
        notNull: { msg: 'Satuan wajib diisi' },
        notEmpty: { msg: 'Satuan tidak boleh kosong' },
      },
    },
    cost_price: {
      type: DataTypes.DECIMAL(12, 2),
      allowNull: false,
      defaultValue: 0,
    },
    auto_cost: { type: DataTypes.BOOLEAN, allowNull: true },
    extra_cost: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0 },
    sell_price: {
      type: DataTypes.DECIMAL(12, 2),
      allowNull: false,
      defaultValue: 0,
    },
    stock: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 0,
    },
    made_to_order: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    },
    missing_materials: { type: DataTypes.VIRTUAL },
    unpriced_materials: { type: DataTypes.VIRTUAL },
    bulk_price: {
      type: DataTypes.DECIMAL(12, 2),
      allowNull: true,
      defaultValue: null,
    },
    pack_unit: { type: DataTypes.STRING(50), allowNull: true },
    pack_size: { type: DataTypes.INTEGER, allowNull: true },
    pack_price: { type: DataTypes.DECIMAL(14, 2), allowNull: true },
    min_order: {
      type: DataTypes.INTEGER,
      allowNull: true,
      defaultValue: null,
    },
    lead_time_days: {
      type: DataTypes.INTEGER,
      allowNull: true,
      defaultValue: null,
    },
    stock_correction_reason: { type: DataTypes.STRING(200), allowNull: true },
    stock_corrected_at: { type: DataTypes.DATE, allowNull: true },
    stock_corrected_by: { type: DataTypes.STRING, allowNull: true },
    description: {
      type: DataTypes.TEXT,
      allowNull: true,
      defaultValue: null,
    },
    // relasi ke promos: produk yang sedang terikat promo tertentu
    promo_id: {
      type: DataTypes.UUID,
      allowNull: true,
      defaultValue: null,
      validate: {
        isUUID: { args: 4, msg: 'Promo ID harus berupa UUID valid' },
      },
    },
    promo_discount: {
      type: DataTypes.DECIMAL(12, 2),
      allowNull: true,
      defaultValue: null,
      validate: {
        min: { args: [0], msg: 'Diskon promo tidak boleh negatif' },
      },
    },
    active: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: true,
    },
    photo_id: {
      type: DataTypes.STRING,
      allowNull: true,
      defaultValue: null,
    },
    photo_url: {
      type: DataTypes.STRING,
      allowNull: true,
      defaultValue: null,
    },
    user_id: {
      type: DataTypes.UUID,
      allowNull: false,
      defaultValue: '00000000-0000-0000-0000-000000000000',
      validate: {
        notNull: { msg: 'User ID wajib diisi' },
        isUUID: { args: 4, msg: 'User ID harus berupa UUID valid' },
      },
    },
    owner_id: {
      type: DataTypes.UUID,
      allowNull: false,
      defaultValue: '00000000-0000-0000-0000-000000000000',
      validate: {
        notNull: { msg: 'Owner ID wajib diisi' },
        isUUID: { args: 4, msg: 'Owner ID harus berupa UUID valid' },
      },
    },
    company_id: {
      type: DataTypes.UUID,
      allowNull: true,
      defaultValue: null,
    },
    source_product_id: {
      type: DataTypes.UUID,
      allowNull: true,
      defaultValue: null,
    },
    created_by: {
      type: DataTypes.STRING(255),
      allowNull: false,
      defaultValue: '',
    },
    updated_by: {
      type: DataTypes.STRING(255),
      allowNull: false,
      defaultValue: '',
    },
    deleted_by: {
      type: DataTypes.STRING(255),
      allowNull: true,
      defaultValue: null,
    },
  },
  {
    sequelize,
    tableName: 'products',
    underscored: true,
    paranoid: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    deletedAt: 'deleted_at',
  }
);

export default Product;
