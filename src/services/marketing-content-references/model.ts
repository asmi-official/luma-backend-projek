import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';

// aset Pustaka Aset yang dipakai sebagai referensi gaya editing satu konten (urut sesuai position)
export interface MarketingContentReferenceAttributes {
  id: string;
  content_id: string;
  asset_id: string;
  position: number;
  created_at?: Date;
  created_by: string;
  updated_at?: Date;
}

export interface MarketingContentReferenceCreationAttributes
  extends Optional<MarketingContentReferenceAttributes, 'id' | 'position'> {}

class MarketingContentReference
  extends Model<MarketingContentReferenceAttributes, MarketingContentReferenceCreationAttributes>
  implements MarketingContentReferenceAttributes
{
  declare id: string;
  declare content_id: string;
  declare asset_id: string;
  declare position: number;
  declare created_at: Date;
  declare created_by: string;
  declare updated_at: Date;

  static associate(models: Record<string, any>): void {
    MarketingContentReference.belongsTo(models['MarketingContent'], {
      foreignKey: 'content_id',
      targetKey: 'id',
      as: 'content',
      constraints: false,
    });
    MarketingContentReference.belongsTo(models['MarketingAsset'], {
      foreignKey: 'asset_id',
      targetKey: 'id',
      as: 'asset',
      constraints: false,
    });
  }
}

MarketingContentReference.init(
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
    },
    content_id: {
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
    tableName: 'marketing_content_references',
    underscored: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    indexes: [{ name: 'mkt_content_ref_content_idx', fields: ['content_id', 'position'] }],
  }
);

export default MarketingContentReference;
