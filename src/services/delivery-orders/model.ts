import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';
import type DeliveryOrderItem from '../delivery-order-items/model';
import type ReturnOrder from '../return-orders/model';
import type SalesOrder from '../sales-orders/model';

// shipping  → surat jalan dibuat, barang dibawa ke customer
// checking  → customer sudah mengunggah foto surat jalannya, menunggu dicocokkan penjual
// received  → foto surat jalan yang ditandatangani sudah diunggah
// cancelled → tidak jadi dikirim, jumlahnya kembali menjadi sisa SO
export type DeliveryOrderStatus = 'shipping' | 'checking' | 'received' | 'cancelled';

export interface DeliveryOrderAttributes {
  id: string;
  do_no: string;
  status: DeliveryOrderStatus;
  sales_order_id: string;
  /** Terisi = barang pengganti untuk return itu, di luar jumlah yang dipesan di SO */
  return_order_id: string | null;
  recipient_name: string;
  /** Yang membawa barangnya: tim sendiri, atau driver jasa angkut */
  sender_name: string | null;
  address: string;
  /** null = dikirim tim sendiri */
  courier: string | null;
  driver_phone: string | null;
  vehicle_no: string | null;
  shipping_paid_by: 'company' | 'customer' | null;
  shipping_cost: string | null; // DECIMAL → string, hanya yang ditanggung penjual
  receipt_url: string | null;
  receipt_uploaded_at: Date | null; // oleh customer
  receipt_reject_reason: string | null;
  original_returned_at: Date | null;
  // nama saat itu, supaya dokumennya tetap terbaca walau akunnya berubah atau dihapus
  issued_by: string | null;
  received_by: string | null;
  cancelled_by: string | null;
  cancel_reason: string | null;
  shortage_reason: string | null; // kenapa yang diterima customer kurang dari yang dikirim
  received_at: Date | null;
  cancelled_at: Date | null;
  /** Surat jalan terakhir terkirim ke WhatsApp customer */
  note_sent_at: Date | null;
  /** Isi QR cek keaslian, sengaja bukan id */
  check_code: string;
  company_id: string;
  owner_id: string;
  created_by: string;
  updated_by: string;
}

export type DeliveryOrderCreationAttributes = Optional<
  DeliveryOrderAttributes,
  'status' | 'return_order_id' | 'receipt_url' | 'receipt_uploaded_at' | 'receipt_reject_reason' | 'original_returned_at' | 'received_by' | 'cancelled_by' | 'cancel_reason' | 'shortage_reason' | 'received_at' | 'cancelled_at'
  | 'note_sent_at' | 'check_code'
>;

class DeliveryOrder extends Model<DeliveryOrderAttributes, DeliveryOrderCreationAttributes> implements DeliveryOrderAttributes {
  declare id: string;
  declare do_no: string;
  declare status: DeliveryOrderStatus;
  declare sales_order_id: string;
  declare return_order_id: string | null;
  declare recipient_name: string;
  declare sender_name: string | null;
  declare address: string;
  declare courier: string | null;
  declare driver_phone: string | null;
  declare vehicle_no: string | null;
  declare shipping_paid_by: 'company' | 'customer' | null;
  declare shipping_cost: string | null;
  declare receipt_url: string | null;
  declare receipt_uploaded_at: Date | null;
  declare receipt_reject_reason: string | null;
  declare original_returned_at: Date | null;
  declare issued_by: string | null;
  declare received_by: string | null;
  declare cancelled_by: string | null;
  declare cancel_reason: string | null;
  declare shortage_reason: string | null;
  declare received_at: Date | null;
  declare cancelled_at: Date | null;
  declare note_sent_at: Date | null;
  declare check_code: string;
  declare company_id: string;
  declare owner_id: string;
  declare created_by: string;
  declare updated_by: string;
  declare created_at: Date;
  declare updated_at: Date;
  declare items: DeliveryOrderItem[];
  declare sales_order: SalesOrder;
  declare return_order: Pick<ReturnOrder, 'id' | 'return_no'> | null;

  static associate(models: Record<string, any>): void {
    // foreign key-nya dibuat lewat migration
    DeliveryOrder.hasMany(models['DeliveryOrderItem'], { foreignKey: 'delivery_order_id', as: 'items', constraints: false });
    DeliveryOrder.belongsTo(models['SalesOrder'], { foreignKey: 'sales_order_id', as: 'sales_order', constraints: false });
    DeliveryOrder.belongsTo(models['ReturnOrder'], { foreignKey: 'return_order_id', as: 'return_order', constraints: false });
  }
}

DeliveryOrder.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    do_no: { type: DataTypes.STRING(100), allowNull: false },
    status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'shipping' },
    sales_order_id: { type: DataTypes.UUID, allowNull: false },
    return_order_id: { type: DataTypes.UUID, allowNull: true },
    recipient_name: { type: DataTypes.STRING(100), allowNull: false },
    sender_name: { type: DataTypes.STRING(100), allowNull: true },
    address: { type: DataTypes.STRING(500), allowNull: false },
    courier: { type: DataTypes.STRING(50), allowNull: true },
    driver_phone: { type: DataTypes.STRING(20), allowNull: true },
    vehicle_no: { type: DataTypes.STRING(20), allowNull: true },
    shipping_paid_by: { type: DataTypes.STRING(10), allowNull: true },
    shipping_cost: { type: DataTypes.DECIMAL(14, 2), allowNull: true },
    receipt_url: { type: DataTypes.TEXT, allowNull: true },
    receipt_uploaded_at: { type: DataTypes.DATE, allowNull: true },
    receipt_reject_reason: { type: DataTypes.STRING(200), allowNull: true },
    original_returned_at: { type: DataTypes.DATE, allowNull: true },
    issued_by: { type: DataTypes.STRING, allowNull: true },
    received_by: { type: DataTypes.STRING, allowNull: true },
    cancelled_by: { type: DataTypes.STRING, allowNull: true },
    cancel_reason: { type: DataTypes.STRING(200), allowNull: true },
    shortage_reason: { type: DataTypes.STRING(200), allowNull: true },
    received_at: { type: DataTypes.DATE, allowNull: true },
    cancelled_at: { type: DataTypes.DATE, allowNull: true },
    note_sent_at: { type: DataTypes.DATE, allowNull: true },
    check_code: { type: DataTypes.UUID, allowNull: false, defaultValue: DataTypes.UUIDV4 },
    company_id: { type: DataTypes.UUID, allowNull: false },
    owner_id: { type: DataTypes.UUID, allowNull: false },
    created_by: { type: DataTypes.STRING, allowNull: false },
    updated_by: { type: DataTypes.STRING, allowNull: false },
  },
  { sequelize, tableName: 'delivery_orders', underscored: true, createdAt: 'created_at', updatedAt: 'updated_at' }
);

export default DeliveryOrder;
