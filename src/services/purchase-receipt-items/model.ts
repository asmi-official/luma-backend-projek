import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';

export interface PurchaseReceiptItemAttributes {
  id: string;
  purchase_receipt_id: string;
  purchase_order_item_id: string;
  /** Diterima sebagai bagian dari pesanan; bisa 0 kalau semuanya ditolak */
  quantity: number;
  /** Ditolak dan dibawa pulang supplier. Tidak masuk stok dan masih ditunggu penggantinya */
  rejected_quantity: number;
  reject_reason: string | null;
  /** Kelebihan yang diberikan gratis: masuk stok, tetapi tidak ditagih dan tidak mengurangi sisa pesanan */
  bonus_quantity: number;
  /** Kelebihan yang langsung dikembalikan */
  excess_quantity: number;
  /** Stok masuk yang dibuat dari barang ini. null = tidak ada yang masuk stok */
  inventory_id: string | null;
  owner_id: string;
}

export type PurchaseReceiptItemCreationAttributes = Optional<PurchaseReceiptItemAttributes, 'id'>;

class PurchaseReceiptItem extends Model<PurchaseReceiptItemAttributes, PurchaseReceiptItemCreationAttributes> implements PurchaseReceiptItemAttributes {
  declare id: string;
  declare purchase_receipt_id: string;
  declare purchase_order_item_id: string;
  declare quantity: number;
  declare rejected_quantity: number;
  declare reject_reason: string | null;
  declare bonus_quantity: number;
  declare excess_quantity: number;
  declare inventory_id: string | null;
  declare owner_id: string;
}

// DECIMAL dibaca dari postgres sebagai string
const amountColumn = (name: 'quantity' | 'rejected_quantity' | 'bonus_quantity' | 'excess_quantity') => ({
  type: DataTypes.DECIMAL(12, 2),
  allowNull: false,
  defaultValue: 0,
  get(this: PurchaseReceiptItem) {
    return Number(this.getDataValue(name));
  },
});

PurchaseReceiptItem.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    purchase_receipt_id: { type: DataTypes.UUID, allowNull: false },
    purchase_order_item_id: { type: DataTypes.UUID, allowNull: false },
    quantity: amountColumn('quantity'),
    rejected_quantity: amountColumn('rejected_quantity'),
    reject_reason: { type: DataTypes.STRING(200), allowNull: true },
    bonus_quantity: amountColumn('bonus_quantity'),
    excess_quantity: amountColumn('excess_quantity'),
    inventory_id: { type: DataTypes.UUID, allowNull: true },
    owner_id: { type: DataTypes.UUID, allowNull: false },
  },
  { sequelize, tableName: 'purchase_receipt_items', underscored: true, timestamps: false }
);

export default PurchaseReceiptItem;
