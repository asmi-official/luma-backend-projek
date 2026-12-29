import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';

/** Uang yang sudah masuk untuk satu SO: transfer yang dicocokkan penjual, atau DP dan pelunasan lewat Midtrans */
export interface SalesOrderTransferAttributes {
  id: string;
  sales_order_id: string;
  amount: string | number; // DECIMAL → string
  /** Bukti transfernya; kosong kalau lewat Midtrans */
  proof_url: string | null;
  /** transactions berstatus partial; kosong kalau lewat transfer */
  transaction_id: string | null;
  /** Nama yang mencocokkannya dengan rekening */
  recorded_by: string;
  owner_id: string;
}

export type SalesOrderTransferCreationAttributes = Optional<SalesOrderTransferAttributes, 'id' | 'transaction_id'>;

class SalesOrderTransfer extends Model<SalesOrderTransferAttributes, SalesOrderTransferCreationAttributes> implements SalesOrderTransferAttributes {
  declare id: string;
  declare sales_order_id: string;
  declare amount: string;
  declare proof_url: string | null;
  declare transaction_id: string | null;
  declare recorded_by: string;
  declare owner_id: string;
  declare created_at: Date;
}

SalesOrderTransfer.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    sales_order_id: { type: DataTypes.UUID, allowNull: false },
    amount: { type: DataTypes.DECIMAL(18, 2), allowNull: false },
    proof_url: { type: DataTypes.TEXT, allowNull: true },
    transaction_id: { type: DataTypes.UUID, allowNull: true },
    recorded_by: { type: DataTypes.STRING, allowNull: false },
    owner_id: { type: DataTypes.UUID, allowNull: false },
  },
  { sequelize, tableName: 'sales_order_transfers', underscored: true, createdAt: 'created_at', updatedAt: false }
);

export default SalesOrderTransfer;
