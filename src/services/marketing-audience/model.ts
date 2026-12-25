import { DataTypes, Model, type CreationOptional, type InferAttributes, type InferCreationAttributes } from 'sequelize';
import sequelize from '../../databases';
import type { AudienceReading, AudienceStatus } from '../../clients/meta-insights';

/** Audiens satu akun sosial media pada satu hari (WIB). Pembacaan berikutnya di hari yang sama memperbarui baris itu */
class MarketingAudienceSnapshot extends Model<
  InferAttributes<MarketingAudienceSnapshot>,
  InferCreationAttributes<MarketingAudienceSnapshot>
> {
  declare id: CreationOptional<string>;
  declare social_account_id: string;
  declare snapshot_date: string;
  declare status: AudienceStatus;
  declare followers: number | null;
  declare reach: number | null;
  declare views: number | null;
  declare interactions: number | null;
  declare demographics: AudienceReading['demographics'];
  declare owner_id: string;
  declare company_id: string | null;
  declare created_at: CreationOptional<Date>;
  declare updated_at: CreationOptional<Date>;
}

MarketingAudienceSnapshot.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    social_account_id: { type: DataTypes.UUID, allowNull: false },
    snapshot_date: { type: DataTypes.DATEONLY, allowNull: false },
    status: { type: DataTypes.STRING(20), allowNull: false },
    followers: { type: DataTypes.INTEGER, allowNull: true },
    reach: { type: DataTypes.INTEGER, allowNull: true },
    views: { type: DataTypes.INTEGER, allowNull: true },
    interactions: { type: DataTypes.INTEGER, allowNull: true },
    demographics: { type: DataTypes.JSONB, allowNull: false, defaultValue: {} },
    owner_id: { type: DataTypes.UUID, allowNull: false },
    company_id: { type: DataTypes.UUID, allowNull: true },
    created_at: DataTypes.DATE,
    updated_at: DataTypes.DATE,
  },
  {
    sequelize,
    tableName: 'marketing_audience_snapshots',
    underscored: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    indexes: [
      { name: 'mkt_audience_account_date_unique', unique: true, fields: ['social_account_id', 'snapshot_date'] },
      { name: 'mkt_audience_owner_idx', fields: ['owner_id', 'company_id'] },
    ],
  }
);

export default MarketingAudienceSnapshot;
