import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';

/** Uang transfer yang sudah dicocokkan penjual. Satu SO bisa beberapa kali kalau yang pertama kurang */
export interface SalesOrderTransferAttributes {
  id: string;
  sales_order_id: string;
  amount: string | number; // DECIMAL → string
  proof_url: string;
  /** Nama yang mencocokkannya dengan rekening */
  recorded_by: string;
  owner_id: string;
}

export type SalesOrderTransferCreationAttributes = Optional<SalesOrderTransferAttributes, 'id'>;

class SalesOrderTransfer extends Model<SalesOrderTransferAttributes, SalesOrderTransferCreationAttributes> implements SalesOrderTransferAttributes {
  declare id: string;
  declare sales_order_id: string;
  declare amount: string;
  declare proof_url: string;
  declare recorded_by: string;
  declare owner_id: string;
  declare created_at: Date;
}

SalesOrderTransfer.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    sales_order_id: { type: DataTypes.UUID, allowNull: false },
    amount: { type: DataTypes.DECIMAL(18, 2), allowNull: false },
    proof_url: { type: DataTypes.TEXT, allowNull: false },
    recorded_by: { type: DataTypes.STRING, allowNull: false },
    owner_id: { type: DataTypes.UUID, allowNull: false },
  },
  { sequelize, tableName: 'sales_order_transfers', underscored: true, createdAt: 'created_at', updatedAt: false }
);

export default SalesOrderTransfer;
