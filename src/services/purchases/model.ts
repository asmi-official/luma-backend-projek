import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';

// status dokumen pembelian:
// - Draft   : masih disusun, stok belum bertambah
// - Selesai : barang diterima, stok cabang bertambah
// - Void    : dibatalkan, stok dikembalikan kalau sebelumnya sudah Selesai
export type PurchaseStatus = 'Draft' | 'Selesai' | 'Void';

export const PURCHASE_STATUSES: PurchaseStatus[] = ['Draft', 'Selesai', 'Void'];

export interface PurchaseAttributes {
  id: string;
  purchase_number: string;    // nomor dokumen, mis. PBL-20261122-0001
  purchase_date: string;      // DATEONLY → 'YYYY-MM-DD', tanggal belanja
  company_id: string;         // cabang/pusat tempat barang masuk
  supplier_name?: string | null;
  note?: string | null;
  total_amount: string;       // DECIMAL → string, total seluruh item
  status: PurchaseStatus;
  // bukti pembelian (foto struk / invoice), opsional
  attachment_id?: string | null;
  attachment_url?: string | null;
  /** Terisi untuk pembayaran PO dan uang kembali dari supplier; baris ini tidak bisa diubah atau dihapus */
  purchase_order_id?: string | null;
  /** Uang pengganti klaim promo dari supplier */
  debit_note_id?: string | null;
  /** Terisi untuk ongkir DO yang ditanggung penjual; juga tidak bisa dihapus */
  delivery_order_id?: string | null;
  user_id: string;
  owner_id: string;
  created_at?: Date;
  created_by: string;
  updated_at?: Date;
  updated_by: string;
  deleted_at?: Date | null;
  deleted_by?: string | null;
}

export interface PurchaseCreationAttributes
  extends Optional<
    PurchaseAttributes,
    | 'id'
    | 'supplier_name'
    | 'note'
    | 'total_amount'
    | 'status'
    | 'attachment_id'
    | 'attachment_url'
    | 'purchase_order_id'
    | 'debit_note_id'
    | 'delivery_order_id'
    | 'deleted_at'
    | 'deleted_by'
  > {}

class Purchase
  extends Model<PurchaseAttributes, PurchaseCreationAttributes>
  implements PurchaseAttributes
{
  declare id: string;
  declare purchase_number: string;
  declare purchase_date: string;
  declare company_id: string;
  declare supplier_name: string | null;
  declare note: string | null;
  declare total_amount: string;
  declare status: PurchaseStatus;
  declare attachment_id: string | null;
  declare attachment_url: string | null;
  declare purchase_order_id: string | null;
  declare debit_note_id: string | null;
  declare delivery_order_id: string | null;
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
    Purchase.hasMany(models['PurchaseItem'], {
      foreignKey: 'purchase_id',
      sourceKey: 'id',
      as: 'items',
      constraints: false,
    });

    Purchase.belongsTo(models['Company'], {
      foreignKey: 'company_id',
      targetKey: 'id',
      as: 'company',
      constraints: false,
    });

    Purchase.belongsTo(models['PurchaseOrder'], {
      foreignKey: 'purchase_order_id',
      as: 'purchase_order',
      constraints: false,
    });
  }
}

Purchase.init(
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
    },
    // digenerate server lewat naming-series, bukan dikirim client
    purchase_number: {
      type: DataTypes.STRING(100),
      allowNull: false,
      validate: {
        notNull: { msg: 'Nomor pembelian wajib diisi' },
        notEmpty: { msg: 'Nomor pembelian tidak boleh kosong' },
      },
    },
    purchase_date: {
      type: DataTypes.DATEONLY,
      allowNull: false,
      validate: {
        notNull: { msg: 'Tanggal belanja wajib diisi' },
        isDate: { args: true, msg: 'Format tanggal belanja tidak valid' },
      },
    },
    company_id: {
      type: DataTypes.UUID,
      allowNull: false,
      validate: {
        notNull: { msg: 'Cabang wajib diisi' },
        isUUID: { args: 4, msg: 'Company ID harus berupa UUID valid' },
      },
    },
    supplier_name: {
      type: DataTypes.STRING(255),
      allowNull: true,
      defaultValue: null,
    },
    note: {
      type: DataTypes.TEXT,
      allowNull: true,
      defaultValue: null,
    },
    // dihitung server dari penjumlahan subtotal item, bukan dikirim client.
    // negatif hanya untuk uang kembali dari supplier PO
    total_amount: {
      type: DataTypes.DECIMAL(14, 2),
      allowNull: false,
      defaultValue: 0,
    },
    // pakai STRING + isIn, bukan ENUM: menambah nilai ENUM baru lewat
    // sync({ alter: true }) sering gagal di postgres
    status: {
      type: DataTypes.STRING(20),
      allowNull: false,
      defaultValue: 'Draft',
      validate: {
        notNull: { msg: 'Status wajib diisi' },
        isIn: {
          args: [PURCHASE_STATUSES],
          msg: `Status harus salah satu dari: ${PURCHASE_STATUSES.join(', ')}`,
        },
      },
    },
    // bukti belanja: foto struk / invoice. mengacu ke tabel files (documents service)
    attachment_id: {
      type: DataTypes.STRING,
      allowNull: true,
      defaultValue: null,
    },
    attachment_url: {
      type: DataTypes.STRING,
      allowNull: true,
      defaultValue: null,
    },
    debit_note_id: { type: DataTypes.UUID, allowNull: true },
    purchase_order_id: {
      type: DataTypes.UUID,
      allowNull: true,
      defaultValue: null,
    },
    delivery_order_id: {
      type: DataTypes.UUID,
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
    tableName: 'purchases',
    underscored: true,
    paranoid: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    deletedAt: 'deleted_at',
    indexes: [
      // nama index ditulis manual & pendek supaya tidak kena batas 63 karakter postgres
      {
        name: 'purchases_owner_number_unique',
        unique: true,
        fields: ['owner_id', 'purchase_number'],
        where: { deleted_at: null },
      },
      { name: 'purchases_owner_date_idx', fields: ['owner_id', 'purchase_date'] },
      { name: 'purchases_company_idx', fields: ['company_id'] },
    ],
  }
);

export default Purchase;
