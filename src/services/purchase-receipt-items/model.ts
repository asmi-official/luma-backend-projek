import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';

export interface PurchaseReceiptItemAttributes {
  id: string;
  purchase_receipt_id: string;
  purchase_order_item_id: string;
  quantity: number;
  /** Stok masuk yang dibuat dari barang ini */
  inventory_id: string;
  owner_id: string;
}

export type PurchaseReceiptItemCreationAttributes = Optional<PurchaseReceiptItemAttributes, 'id'>;

class PurchaseReceiptItem extends Model<PurchaseReceiptItemAttributes, PurchaseReceiptItemCreationAttributes> implements PurchaseReceiptItemAttributes {
  declare id: string;
  declare purchase_receipt_id: string;
  declare purchase_order_item_id: string;
  declare quantity: number;
  declare inventory_id: string;
  declare owner_id: string;
}

PurchaseReceiptItem.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    purchase_receipt_id: { type: DataTypes.UUID, allowNull: false },
    purchase_order_item_id: { type: DataTypes.UUID, allowNull: false },
    // DECIMAL dibaca dari postgres sebagai string
    quantity: {
      type: DataTypes.DECIMAL(12, 2),
      allowNull: false,
      get() {
        return Number(this.getDataValue('quantity'));
      },
    },
    inventory_id: { type: DataTypes.UUID, allowNull: false },
    owner_id: { type: DataTypes.UUID, allowNull: false },
  },
  { sequelize, tableName: 'purchase_receipt_items', underscored: true, timestamps: false }
);

export default PurchaseReceiptItem;
