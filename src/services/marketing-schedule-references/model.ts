import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';

// aset Pustaka Aset yang dipakai sebagai referensi gaya editing setiap konten jadwal (urut sesuai position)
export interface MarketingScheduleReferenceAttributes {
  id: string;
  schedule_id: string;
  asset_id: string;
  position: number;
  created_at?: Date;
  created_by: string;
}

export interface MarketingScheduleReferenceCreationAttributes
  extends Optional<MarketingScheduleReferenceAttributes, 'id' | 'position'> {}

class MarketingScheduleReference
  extends Model<MarketingScheduleReferenceAttributes, MarketingScheduleReferenceCreationAttributes>
  implements MarketingScheduleReferenceAttributes
{
  declare id: string;
  declare schedule_id: string;
  declare asset_id: string;
  declare position: number;
  declare created_at: Date;
  declare created_by: string;

  static associate(models: Record<string, any>): void {
    MarketingScheduleReference.belongsTo(models['MarketingSchedule'], {
      foreignKey: 'schedule_id',
      targetKey: 'id',
      as: 'schedule',
      constraints: false,
    });
    MarketingScheduleReference.belongsTo(models['MarketingAsset'], {
      foreignKey: 'asset_id',
      targetKey: 'id',
      as: 'asset',
      constraints: false,
    });
  }
}

MarketingScheduleReference.init(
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
    asset_id: {
      type: DataTypes.UUID,
      allowNull: false,
    },
    position: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 0,
    },
    created_by: {
      type: DataTypes.STRING(255),
      allowNull: false,
    },
  },
  {
    sequelize,
    tableName: 'marketing_schedule_references',
    underscored: true,
    createdAt: 'created_at',
    updatedAt: false,
  }
);

export default MarketingScheduleReference;
