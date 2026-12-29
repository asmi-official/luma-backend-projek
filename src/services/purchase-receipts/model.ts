import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';
import type PurchaseReceiptItem from '../purchase-receipt-items/model';

/** Satu kedatangan barang dari supplier; tidak bisa diubah atau dihapus karena stoknya sudah bertambah */
export interface PurchaseReceiptAttributes {
  id: string;
  purchase_order_id: string;
  /** Terisi untuk barang pengganti return, yang tidak menambah jumlah datang di PO */
  return_order_id: string | null;
  /** Foto surat jalan supplier */
  photo_url: string;
  /** Foto barang yang ditolak dan dibawa pulang supplier */
  reject_photo_url: string | null;
  /** Nama yang menerima barangnya */
  received_by: string;
  /** Nama akun yang mencatatnya di Luma */
  recorded_by: string;
  owner_id: string;
}

export type PurchaseReceiptCreationAttributes = Optional<PurchaseReceiptAttributes, 'id' | 'return_order_id' | 'reject_photo_url'>;

class PurchaseReceipt extends Model<PurchaseReceiptAttributes, PurchaseReceiptCreationAttributes> implements PurchaseReceiptAttributes {
  declare id: string;
  declare purchase_order_id: string;
  declare return_order_id: string | null;
  declare photo_url: string;
  declare reject_photo_url: string | null;
  declare received_by: string;
  declare recorded_by: string;
  declare owner_id: string;
  declare created_at: Date;
  declare items: PurchaseReceiptItem[];

  static associate(models: Record<string, any>): void {
    // foreign key-nya dibuat lewat migration
    PurchaseReceipt.hasMany(models['PurchaseReceiptItem'], { foreignKey: 'purchase_receipt_id', as: 'items', constraints: false });
  }
}

PurchaseReceipt.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    purchase_order_id: { type: DataTypes.UUID, allowNull: false },
    return_order_id: { type: DataTypes.UUID, allowNull: true },
    photo_url: { type: DataTypes.TEXT, allowNull: false },
    reject_photo_url: { type: DataTypes.TEXT, allowNull: true },
    received_by: { type: DataTypes.STRING(100), allowNull: false },
    recorded_by: { type: DataTypes.STRING, allowNull: false },
    owner_id: { type: DataTypes.UUID, allowNull: false },
  },
  { sequelize, tableName: 'purchase_receipts', underscored: true, createdAt: 'created_at', updatedAt: false }
);

export default PurchaseReceipt;
