import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';
import type PurchaseOrderItem from '../purchase-order-items/model';
import type PurchaseOrder from '../purchase-orders/model';
import type SalesOrder from '../sales-orders/model';

/** Satu barang bonus atau potongan dari PO yang diberikan ke satu customer */
export interface BonusShareAttributes {
  id: string;
  purchase_order_id: string;
  /** Kosong = potongan harga */
  purchase_order_item_id: string | null;
  quantity: number | null;
  amount: string | number | null;
  customer_name: string;
  customer_phone: string;
  /** Kosong = disimpan sampai customer ini punya SO */
  sales_order_id: string | null;
  /** Baris bonusnya di SO; kosong untuk potongan */
  sales_order_item_id: string | null;
  shared_by: string;
  cancelled_at: Date | null;
  cancelled_by: string | null;
  /** Sudah masuk ringkasan mingguan ke supplier */
  reported_at: Date | null;
  owner_id: string;
}

export type BonusShareCreationAttributes = Optional<BonusShareAttributes, 'id' | 'sales_order_id' | 'sales_order_item_id' | 'cancelled_at' | 'cancelled_by' | 'reported_at'>;

class BonusShare extends Model<BonusShareAttributes, BonusShareCreationAttributes> implements BonusShareAttributes {
  declare id: string;
  declare purchase_order_id: string;
  declare purchase_order_item_id: string | null;
  declare quantity: number | null;
  declare amount: number | null;
  declare customer_name: string;
  declare customer_phone: string;
  declare sales_order_id: string | null;
  declare sales_order_item_id: string | null;
  declare shared_by: string;
  declare cancelled_at: Date | null;
  declare cancelled_by: string | null;
  declare reported_at: Date | null;
  declare owner_id: string;
  declare created_at: Date;
  declare purchase_order: Pick<PurchaseOrder, 'id' | 'po_no' | 'company_id'>;
  declare item: Pick<PurchaseOrderItem, 'id' | 'name' | 'unit'> | null;
  declare sales_order: Pick<SalesOrder, 'id' | 'so_no' | 'status'> | null;

  static associate(models: Record<string, any>): void {
    BonusShare.belongsTo(models['PurchaseOrder'], { foreignKey: 'purchase_order_id', as: 'purchase_order', constraints: false });
    BonusShare.belongsTo(models['PurchaseOrderItem'], { foreignKey: 'purchase_order_item_id', as: 'item', constraints: false });
    BonusShare.belongsTo(models['SalesOrder'], { foreignKey: 'sales_order_id', as: 'sales_order', constraints: false });
  }
}

BonusShare.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    purchase_order_id: { type: DataTypes.UUID, allowNull: false },
    purchase_order_item_id: { type: DataTypes.UUID, allowNull: true },
    quantity: { type: DataTypes.INTEGER, allowNull: true },
    amount: {
      type: DataTypes.DECIMAL(18, 2),
      allowNull: true,
      get() {
        const value = this.getDataValue('amount');
        return value === null || value === undefined ? null : Number(value);
      },
    },
    customer_name: { type: DataTypes.STRING(150), allowNull: false },
    customer_phone: { type: DataTypes.STRING(30), allowNull: false },
    sales_order_id: { type: DataTypes.UUID, allowNull: true },
    sales_order_item_id: { type: DataTypes.UUID, allowNull: true },
    shared_by: { type: DataTypes.STRING, allowNull: false },
    cancelled_at: { type: DataTypes.DATE, allowNull: true },
    cancelled_by: { type: DataTypes.STRING, allowNull: true },
    reported_at: { type: DataTypes.DATE, allowNull: true },
    owner_id: { type: DataTypes.UUID, allowNull: false },
  },
  { sequelize, tableName: 'bonus_shares', underscored: true, createdAt: 'created_at', updatedAt: false }
);

export default BonusShare;
