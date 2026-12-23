import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';

// folder Pustaka Aset: wadah gambar & video yang bisa dipilih sebagai referensi gaya konten AI
export interface MarketingAssetFolderAttributes {
  id: string;
  name: string;
  user_id: string;
  owner_id: string;
  company_id: string | null; // cabang pemilik
  created_at?: Date;
  created_by: string;
  updated_at?: Date;
  updated_by: string;
  deleted_at?: Date | null;
  deleted_by?: string | null;
}

export interface MarketingAssetFolderCreationAttributes
  extends Optional<MarketingAssetFolderAttributes, 'id' | 'deleted_at' | 'deleted_by'> {}

class MarketingAssetFolder
  extends Model<MarketingAssetFolderAttributes, MarketingAssetFolderCreationAttributes>
  implements MarketingAssetFolderAttributes
{
  declare id: string;
  declare name: string;
  declare user_id: string;
  declare owner_id: string;
  declare company_id: string | null;
  declare created_at: Date;
  declare created_by: string;
  declare updated_at: Date;
  declare updated_by: string;
  declare deleted_at: Date | null;
  declare deleted_by: string | null;

  static associate(models: Record<string, any>): void {
    MarketingAssetFolder.hasMany(models['MarketingAsset'], {
      foreignKey: 'folder_id',
      sourceKey: 'id',
      as: 'assets',
      constraints: false,
    });
  }
}

MarketingAssetFolder.init(
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
    },
    name: {
      type: DataTypes.STRING(100),
      allowNull: false,
      validate: {
        notNull: { msg: 'Nama folder wajib diisi' },
        notEmpty: { msg: 'Nama folder wajib diisi' },
      },
    },
    user_id: {
      type: DataTypes.UUID,
      allowNull: false,
      validate: {
        notNull: { msg: 'User ID wajib diisi' },
      },
    },
    owner_id: {
      type: DataTypes.UUID,
      allowNull: false,
      validate: {
        notNull: { msg: 'Owner ID wajib diisi' },
      },
    },
    company_id: {
      type: DataTypes.UUID,
      allowNull: true,
    },
    created_by: {
      type: DataTypes.STRING(255),
      allowNull: false,
      validate: {
        notNull: { msg: 'Created by wajib diisi' },
      },
    },
    updated_by: {
      type: DataTypes.STRING(255),
      allowNull: false,
      validate: {
        notNull: { msg: 'Updated by wajib diisi' },
      },
    },
    deleted_by: {
      type: DataTypes.STRING(255),
      allowNull: true,
      defaultValue: null,
    },
  },
  {
    sequelize,
    tableName: 'marketing_asset_folders',
    underscored: true,
    paranoid: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    deletedAt: 'deleted_at',
  }
);

export default MarketingAssetFolder;
