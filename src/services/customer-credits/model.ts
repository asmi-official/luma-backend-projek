import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';

/** Batas hutang dari Owner untuk satu customer, yang dikenali dari nomor WhatsApp-nya. Tanpa baris = belum boleh berhutang */
export interface CustomerCreditAttributes {
  id: string;
  owner_id: string;
  /** 08xx, sama dengan sales_orders.contact_phone */
  phone: string;
  customer_name: string;
  /** 0 = tidak boleh berhutang lagi */
  credit_limit: string | number;
  /** Jatuh tempo bawaan di form Sales Order */
  tempo_days: number;
  updated_by: string;
}

class CustomerCredit extends Model<CustomerCreditAttributes, Optional<CustomerCreditAttributes, 'id'>> implements CustomerCreditAttributes {
  declare id: string;
  declare owner_id: string;
  declare phone: string;
  declare customer_name: string;
  declare credit_limit: string;
  declare tempo_days: number;
  declare updated_by: string;
  declare updated_at: Date;
}

CustomerCredit.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    owner_id: { type: DataTypes.UUID, allowNull: false },
    phone: { type: DataTypes.STRING(20), allowNull: false },
    customer_name: { type: DataTypes.STRING(150), allowNull: false },
    credit_limit: { type: DataTypes.DECIMAL(18, 2), allowNull: false },
    tempo_days: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 14 },
    updated_by: { type: DataTypes.STRING, allowNull: false },
  },
  { sequelize, tableName: 'customer_credits', underscored: true, createdAt: 'created_at', updatedAt: 'updated_at', indexes: [{ unique: true, fields: ['owner_id', 'phone'] }] }
);

export default CustomerCredit;
