import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';

export type SalePaymentMethod = 'cash' | 'qris' | 'card';
export const SALE_PAYMENT_METHODS: SalePaymentMethod[] = ['cash', 'qris', 'card'];

export interface SaleAttributes {
  id: string;
  sale_number: string;
  client_reference: string;   // dibuat kasir per pembayaran; kiriman ulang tidak memotong stok dua kali
  company_id: string;
  cashier_name: string;
  payment_method: SalePaymentMethod;
  subtotal: string;
  tax: string;
  total: string;
  status: string;             // selalu 'paid'; pembatalan & refund belum ada
  user_id: string;
  owner_id: string;
  created_at?: Date;
  created_by: string;
  updated_at?: Date;
  updated_by: string;
}

export interface SaleCreationAttributes extends Optional<SaleAttributes, 'id' | 'status'> {}

class Sale extends Model<SaleAttributes, SaleCreationAttributes> implements SaleAttributes {
  declare id: string;
  declare sale_number: string;
  declare client_reference: string;
  declare company_id: string;
  declare cashier_name: string;
  declare payment_method: SalePaymentMethod;
  declare subtotal: string;
  declare tax: string;
  declare total: string;
  declare status: string;
  declare user_id: string;
  declare owner_id: string;
  declare created_at: Date;
  declare created_by: string;
  declare updated_at: Date;
  declare updated_by: string;

  static associate(models: Record<string, any>): void {
    Sale.hasMany(models['SaleItem'], {
      foreignKey: 'sale_id',
      as: 'items',
      constraints: false,
    });

    Sale.belongsTo(models['Company'], {
      foreignKey: 'company_id',
      targetKey: 'id',
      as: 'company',
      constraints: false,
    });
  }
}

Sale.init(
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
    },
    sale_number: {
      type: DataTypes.STRING(100),
      allowNull: false,
    },
    client_reference: {
      type: DataTypes.UUID,
      allowNull: false,
    },
    company_id: {
      type: DataTypes.UUID,
      allowNull: false,
    },
    cashier_name: {
      type: DataTypes.STRING(255),
      allowNull: false,
    },
    payment_method: {
      type: DataTypes.STRING(20),
      allowNull: false,
    },
    subtotal: {
      type: DataTypes.DECIMAL(14, 2),
      allowNull: false,
    },
    tax: {
      type: DataTypes.DECIMAL(14, 2),
      allowNull: false,
    },
    total: {
      type: DataTypes.DECIMAL(14, 2),
      allowNull: false,
    },
    status: {
      type: DataTypes.STRING(20),
      allowNull: false,
      defaultValue: 'paid',
    },
    user_id: {
      type: DataTypes.UUID,
      allowNull: false,
    },
    owner_id: {
      type: DataTypes.UUID,
      allowNull: false,
    },
    created_by: {
      type: DataTypes.STRING(255),
      allowNull: false,
    },
    updated_by: {
      type: DataTypes.STRING(255),
      allowNull: false,
    },
  },
  {
    sequelize,
    tableName: 'sales',
    underscored: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
  }
);

export default Sale;
