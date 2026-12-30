import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';
import type { ReturnType } from '../return-orders/model';
import type { CopyProgress, CopyReport } from '../copy-jobs/types';

// PAYMENT_SUCCESS     → pembayaran lewat Midtrans (QRIS, VA, e-wallet) masuk; Tunai tidak dikirim
// PAYMENT_STOCK_SHORT → pembayaran masuk, tetapi stoknya kurang
// TRANSACTION_REFUNDED → transaksi lunas dibatalkan
// SHIFT_DIFFERENCE    → uang di laci tidak cocok saat kasir ditutup
// STOCK_LOW / EMPTY   → stok produk menipis / habis karena penjualan
// PRODUCT_COPY_*, CATEGORY_COPY_* → satu kali salin ke cabang lain, hanya untuk yang menyalin; barisnya berganti dari RUNNING
//                       ke hasilnya: DONE, SKIPPED (ada kategori yang belum ada di cabang tujuan), atau FAILED
// PROMO_ENDING        → promo berakhir besok
// CONTENT_*           → tayang terjadwal berhasil / tidak jadi diposting
// SALES_ORDER_NEW     → pesanan partai baru dari toko online
// SALES_ORDER_PAID    → Sales Order lunas, bisa mulai dikerjakan
// SALES_ORDER_DEPOSIT  → DP-nya sudah masuk
// SALES_ORDER_APPROVED / _CHANGE → jawaban customer atas syarat DP atau Tempo
// PAYABLE_DUE          → hutang ke supplier akan atau sudah jatuh tempo
// SALES_ORDER_TRANSFER → customer mengirim bukti transfer yang perlu dicek
// DELIVERY_RECEIPT    → customer mengunggah foto surat jalan yang perlu dicek
// RETURN_APPROVED     → customer atau supplier menyetujui return, jadi resmi
// RETURN_CHANGE_REQUESTED → customer atau supplier minta jumlah return diubah
// PURCHASE_ORDER_*    → supplier menyetujui PO, atau minta PO-nya diubah
// PURCHASE_PAYMENT_*  → supplier sudah mengecek uang PO yang ditransfer: diterima atau belum
// TRADE_PROMO_*       → promo partai: menunggu izin Owner, disetujui, minta diubah, atau dihentikan supplier; batas klaimnya mendekat
// SUPPLIER_AGREEMENT_* → supplier menyetujui kesepakatan harga atau biaya, atau minta diubah
// DEBIT_NOTE_*        → jawaban supplier atas klaim, dan penggantian yang perlu dicek
// SALES_ORDER_DOUBLE_PAID → pembayaran kedua untuk SO yang sudah lunas
// FEEDBACK_STATUS     → tim Luma mengubah status laporan, hanya untuk pelapornya
export type NotificationType =
  | 'PAYMENT_SUCCESS'
  | 'PAYMENT_STOCK_SHORT'
  | 'TRANSACTION_REFUNDED'
  | 'SHIFT_DIFFERENCE'
  | 'STOCK_LOW'
  | 'STOCK_EMPTY'
  | 'PRODUCT_COPY_RUNNING'
  | 'PRODUCT_COPY_DONE'
  | 'PRODUCT_COPY_SKIPPED'
  | 'PRODUCT_COPY_FAILED'
  | 'CATEGORY_COPY_RUNNING'
  | 'CATEGORY_COPY_DONE'
  | 'CATEGORY_COPY_FAILED'
  | 'PROMO_ENDING'
  | 'CONTENT_PUBLISHED'
  | 'CONTENT_FAILED'
  | 'FEEDBACK_STATUS'
  | 'SALES_ORDER_NEW'
  | 'SALES_ORDER_PAID'
  | 'SALES_ORDER_TRANSFER'
  | 'SALES_ORDER_DEPOSIT'
  | 'SALES_ORDER_APPROVED'
  | 'SALES_ORDER_CHANGE'
  | 'PAYABLE_DUE'
  | 'DELIVERY_RECEIPT'
  | 'RETURN_APPROVED'
  | 'RETURN_CHANGE_REQUESTED'
  | 'PURCHASE_ORDER_APPROVED'
  | 'PURCHASE_ORDER_CHANGE'
  | 'PURCHASE_PAYMENT_RECEIVED'
  | 'PURCHASE_PAYMENT_DENIED'
  | 'TRADE_PROMO_WAITING'
  | 'TRADE_PROMO_APPROVED'
  | 'TRADE_PROMO_CHANGE'
  | 'TRADE_PROMO_STOPPED'
  | 'TRADE_PROMO_CLAIM_DUE'
  | 'SUPPLIER_AGREEMENT_APPROVED'
  | 'SUPPLIER_AGREEMENT_CHANGE'
  | 'DEBIT_NOTE_APPROVED'
  | 'DEBIT_NOTE_CHANGE'
  | 'DEBIT_NOTE_PAYMENT'
  | 'CREDIT_NOTE_REVIEW'
  | 'CREDIT_NOTE_APPROVED'
  | 'CREDIT_NOTE_CHANGE'
  | 'SALES_ORDER_DOUBLE_PAID';

/** RETURN_*: tab menu Return yang memuatnya. Salinan: persen lalu laporannya. FEEDBACK_STATUS: laporannya, karena reference_id-nya baris riwayat status */
export type NotificationDetails = CopyProgress | CopyReport | { feedback_id: string } | { return_type: ReturnType };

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
  details: NotificationDetails | null;
  created_at?: Date;
}

export interface NotificationCreationAttributes
  extends Optional<NotificationAttributes, 'id' | 'reference_id' | 'company_id' | 'user_id' | 'read_by' | 'details'> {}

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
  declare details: NotificationDetails | null;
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
    details: { type: DataTypes.JSONB, allowNull: true, defaultValue: null },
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
      {
        name: 'notifications_copy_running_unique',
        unique: true,
        fields: ['owner_id', 'type'],
        where: { type: ['PRODUCT_COPY_RUNNING', 'CATEGORY_COPY_RUNNING'] },
      },
    ],
  }
);

export default Notification;
