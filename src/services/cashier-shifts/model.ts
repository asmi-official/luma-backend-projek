import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';

// kolom DECIMAL dikembalikan Sequelize sebagai string
export interface CashierShiftAttributes {
  id: string;
  opening_cash: string | number; // modal di laci saat kasir dibuka
  closing_cash?: string | number | null; // uang di laci yang dihitung kasir saat menutup
  note?: string | null;
  opened_at: Date;
  closed_at?: Date | null; // kosong = masih buka
  closed_by?: string | null; // bisa bukan kasirnya, mis. Owner menutup shift yang lupa ditutup
  company_id: string;
  owner_id: string;
  user_id: string; // kasir
}

export interface CashierShiftCreationAttributes
  extends Optional<CashierShiftAttributes, 'id' | 'closing_cash' | 'note' | 'opened_at' | 'closed_at' | 'closed_by'> {}

class CashierShift extends Model<CashierShiftAttributes, CashierShiftCreationAttributes> implements CashierShiftAttributes {
  declare id: string;
  declare opening_cash: string;
  declare closing_cash: string | null;
  declare note: string | null;
  declare opened_at: Date;
  declare closed_at: Date | null;
  declare closed_by: string | null;
  declare company_id: string;
  declare owner_id: string;
  declare user_id: string;

  static associate(models: Record<string, any>): void {
    CashierShift.belongsTo(models['User'], { foreignKey: 'user_id', as: 'cashier', constraints: false });
    CashierShift.belongsTo(models['User'], { foreignKey: 'closed_by', as: 'closer', constraints: false });
    CashierShift.belongsTo(models['Company'], { foreignKey: 'company_id', as: 'company', constraints: false });
  }
}

CashierShift.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    opening_cash: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    closing_cash: { type: DataTypes.DECIMAL(14, 2), allowNull: true },
    note: { type: DataTypes.STRING(255), allowNull: true },
    opened_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    closed_at: { type: DataTypes.DATE, allowNull: true },
    closed_by: { type: DataTypes.UUID, allowNull: true },
    company_id: { type: DataTypes.UUID, allowNull: false },
    owner_id: { type: DataTypes.UUID, allowNull: false },
    user_id: { type: DataTypes.UUID, allowNull: false },
  },
  { sequelize, tableName: 'cashier_shifts', underscored: true, timestamps: false }
);

export default CashierShift;
