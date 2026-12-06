import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';

// akun sosial media yang boleh dipakai satu jadwal tayang
export interface MarketingScheduleAccountAttributes {
  id: string;
  schedule_id: string;
  social_account_id: string;
  created_at?: Date;
  created_by: string;
}

export interface MarketingScheduleAccountCreationAttributes extends Optional<MarketingScheduleAccountAttributes, 'id'> {}

class MarketingScheduleAccount
  extends Model<MarketingScheduleAccountAttributes, MarketingScheduleAccountCreationAttributes>
  implements MarketingScheduleAccountAttributes
{
  declare id: string;
  declare schedule_id: string;
  declare social_account_id: string;
  declare created_at: Date;
  declare created_by: string;

  static associate(models: Record<string, any>): void {
    MarketingScheduleAccount.belongsTo(models['MarketingSchedule'], {
      foreignKey: 'schedule_id',
      targetKey: 'id',
      as: 'schedule',
      constraints: false,
    });
    MarketingScheduleAccount.belongsTo(models['MarketingSocialAccount'], {
      foreignKey: 'social_account_id',
      targetKey: 'id',
      as: 'account',
      constraints: false,
    });
  }
}

MarketingScheduleAccount.init(
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
    },
    schedule_id: {
      type: DataTypes.UUID,
      allowNull: false,
    },
    social_account_id: {
      type: DataTypes.UUID,
      allowNull: false,
    },
    created_by: {
      type: DataTypes.STRING(255),
      allowNull: false,
    },
  },
  {
    sequelize,
    tableName: 'marketing_schedule_accounts',
    underscored: true,
    createdAt: 'created_at',
    updatedAt: false,
  }
);

export default MarketingScheduleAccount;
