import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';
import type PurchaseOrderItem from '../purchase-order-items/model';
import type SupplierAgreement from '../supplier-agreements/model';

/** Satu barang PO yang harganya lebih mahal dari yang benar. Jumlah dan harganya per satuan stok, sama dengan baris PO-nya */
export interface DebitNoteItemAttributes {
  id: string;
  debit_note_id: string;
  purchase_order_item_id: string;
  /** Kosong kalau harga benarnya diisi sendiri dengan bukti */
  supplier_agreement_id: string | null;
  quantity: string | number;
  billed_price: string | number;
  agreed_price: string | number;
  amount: string | number;
  owner_id: string;
}

export type DebitNoteItemCreationAttributes = Optional<DebitNoteItemAttributes, 'id'>;

class DebitNoteItem extends Model<DebitNoteItemAttributes, DebitNoteItemCreationAttributes> implements DebitNoteItemAttributes {
  declare id: string;
  declare debit_note_id: string;
  declare purchase_order_item_id: string;
  declare supplier_agreement_id: string | null;
  declare quantity: number;
  declare billed_price: number;
  declare agreed_price: number;
  declare amount: number;
  declare owner_id: string;
  declare order_item: Pick<PurchaseOrderItem, 'id' | 'name' | 'unit' | 'pack_unit' | 'pack_size'>;
  declare agreement: Pick<SupplierAgreement, 'id' | 'agreement_no' | 'approved_at' | 'approved_by'> | null;

  static associate(models: Record<string, any>): void {
    DebitNoteItem.belongsTo(models['PurchaseOrderItem'], { foreignKey: 'purchase_order_item_id', as: 'order_item', constraints: false });
    DebitNoteItem.belongsTo(models['SupplierAgreement'], { foreignKey: 'supplier_agreement_id', as: 'agreement', constraints: false });
  }
}

const number = (name: 'quantity' | 'billed_price' | 'agreed_price' | 'amount') => ({
  type: DataTypes.DECIMAL,
  allowNull: false,
  get(this: DebitNoteItem) {
    return Number(this.getDataValue(name));
  },
});

DebitNoteItem.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    debit_note_id: { type: DataTypes.UUID, allowNull: false },
    purchase_order_item_id: { type: DataTypes.UUID, allowNull: false },
    supplier_agreement_id: { type: DataTypes.UUID, allowNull: true },
    quantity: number('quantity'),
    billed_price: number('billed_price'),
    agreed_price: number('agreed_price'),
    amount: number('amount'),
    owner_id: { type: DataTypes.UUID, allowNull: false },
  },
  { sequelize, tableName: 'debit_note_items', underscored: true, timestamps: false }
);

export default DebitNoteItem;
