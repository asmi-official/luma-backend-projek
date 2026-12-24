import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';

// PAYMENT_SUCCESS     → pembayaran lewat Midtrans (QRIS, VA, e-wallet) masuk; Tunai tidak dikirim
// PAYMENT_STOCK_SHORT → pembayaran masuk, tetapi stoknya kurang
// TRANSACTION_REFUNDED → transaksi lunas dibatalkan
// SHIFT_DIFFERENCE    → uang di laci tidak cocok saat kasir ditutup
// STOCK_LOW / EMPTY   → stok produk menipis / habis karena penjualan
// PRODUCT_COPY_SKIPPED → ada produk yang tidak ikut tersalin ke cabang lain, hanya untuk yang menyalin
// PROMO_ENDING        → promo berakhir besok
// CONTENT_*           → tayang terjadwal berhasil / tidak jadi diposting
// FEEDBACK_STATUS     → tim Luma mengubah status laporan, hanya untuk pelapornya
export type NotificationType =
  | 'PAYMENT_SUCCESS'
  | 'PAYMENT_STOCK_SHORT'
  | 'TRANSACTION_REFUNDED'
  | 'SHIFT_DIFFERENCE'
  | 'STOCK_LOW'
  | 'STOCK_EMPTY'
  | 'PRODUCT_COPY_SKIPPED'
  | 'PROMO_ENDING'
  | 'CONTENT_PUBLISHED'
  | 'CONTENT_FAILED'
  | 'FEEDBACK_STATUS';

export interface NotificationAttributes {
  id: string;
  type: NotificationType;
  title: string;
  message: string;
  menu: string; // value_param MENU_APP_LUMA
  reference_id: string | null; // id data yang dimaksud, tabelnya mengikuti type
  company_id: string | null;
  owner_id: string;
  user_id: string | null; // null = semua yang boleh membuka menu dan cabangnya
  read_by: string[];
  created_at?: Date;
}

export interface NotificationCreationAttributes
  extends Optional<NotificationAttributes, 'id' | 'reference_id' | 'company_id' | 'user_id' | 'read_by'> {}

class Notification
  extends Model<NotificationAttributes, NotificationCreationAttributes>
  implements NotificationAttributes
{
  declare id: string;
  declare type: NotificationType;
  declare title: string;
  declare message: string;
  declare menu: string;
  declare reference_id: string | null;
  declare company_id: string | null;
  declare owner_id: string;
  declare user_id: string | null;
  declare read_by: string[];
  declare created_at: Date;

  static associate(models: Record<string, any>): void {
    Notification.belongsTo(models['Company'], { foreignKey: 'company_id', targetKey: 'id', as: 'company', constraints: false });
  }
}

Notification.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    type: { type: DataTypes.STRING(50), allowNull: false },
    title: { type: DataTypes.STRING(150), allowNull: false },
    message: { type: DataTypes.TEXT, allowNull: false },
    menu: { type: DataTypes.STRING(100), allowNull: false },
    reference_id: { type: DataTypes.UUID, allowNull: true, defaultValue: null },
    company_id: { type: DataTypes.UUID, allowNull: true, defaultValue: null },
    owner_id: { type: DataTypes.UUID, allowNull: false },
    user_id: { type: DataTypes.UUID, allowNull: true, defaultValue: null },
    read_by: { type: DataTypes.ARRAY(DataTypes.UUID), allowNull: false, defaultValue: [] },
  },
  {
    sequelize,
    tableName: 'notifications',
    underscored: true,
    createdAt: 'created_at',
    updatedAt: false,
    indexes: [
      { name: 'notifications_owner_created_idx', fields: ['owner_id', 'created_at'] },
      { name: 'notifications_reference_idx', fields: ['reference_id', 'type'] },
      { name: 'notifications_created_idx', fields: ['created_at'] },
    ],
  }
);

export default Notification;
