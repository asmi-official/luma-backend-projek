import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';

export type MarketingAssetMediaType = 'image' | 'video';
export const MARKETING_ASSET_MEDIA_TYPES: MarketingAssetMediaType[] = ['image', 'video'];

// ref_type file aset & thumbnail video di tabel files (service documents)
export const MARKETING_ASSET_FILE_REF_TYPE = 'FILE_MARKETING_ASSET';
export const MARKETING_ASSET_THUMBNAIL_REF_TYPE = 'FILE_MARKETING_ASSET_THUMBNAIL';

export interface MarketingAssetAttributes {
  id: string;
  folder_id: string;
  name: string;
  media_type: MarketingAssetMediaType;
  mime_type: string;
  file_id: string; // id di tabel files
  file_url: string;
  // frame video (dibuat browser saat upload): dipakai sebagai pratinjau & gambar referensi untuk AI
  thumbnail_file_id: string | null;
  thumbnail_url: string | null;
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

export interface MarketingAssetCreationAttributes
  extends Optional<MarketingAssetAttributes, 'id' | 'thumbnail_file_id' | 'thumbnail_url' | 'deleted_at' | 'deleted_by'> {}

class MarketingAsset extends Model<MarketingAssetAttributes, MarketingAssetCreationAttributes> implements MarketingAssetAttributes {
  declare id: string;
  declare folder_id: string;
  declare name: string;
  declare media_type: MarketingAssetMediaType;
  declare mime_type: string;
  declare file_id: string;
  declare file_url: string;
  declare thumbnail_file_id: string | null;
  declare thumbnail_url: string | null;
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
    // constraints: false → asosiasi hanya untuk include/query, foreign key dikelola lewat migration
    MarketingAsset.belongsTo(models['MarketingAssetFolder'], {
      foreignKey: 'folder_id',
      targetKey: 'id',
      as: 'folder',
      constraints: false,
    });
  }
}

MarketingAsset.init(
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
    },
    folder_id: {
      type: DataTypes.UUID,
      allowNull: false,
      validate: {
        notNull: { msg: 'Folder wajib diisi' },
      },
    },
    name: {
      type: DataTypes.STRING(150),
      allowNull: false,
      validate: {
        notNull: { msg: 'Nama aset wajib diisi' },
      },
    },
    media_type: {
      type: DataTypes.STRING(10),
      allowNull: false,
      validate: {
        isIn: { args: [MARKETING_ASSET_MEDIA_TYPES], msg: 'Jenis aset harus image atau video' },
      },
    },
    mime_type: {
      type: DataTypes.STRING(100),
      allowNull: false,
    },
    file_id: {
      type: DataTypes.UUID,
      allowNull: false,
    },
    file_url: {
      type: DataTypes.TEXT,
      allowNull: false,
      validate: {
        notNull: { msg: 'File aset wajib diisi' },
      },
    },
    thumbnail_file_id: {
      type: DataTypes.UUID,
      allowNull: true,
      defaultValue: null,
    },
    thumbnail_url: {
      type: DataTypes.TEXT,
      allowNull: true,
      defaultValue: null,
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
    tableName: 'marketing_assets',
    underscored: true,
    paranoid: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    deletedAt: 'deleted_at',
    indexes: [
      { name: 'mkt_asset_owner_folder_idx', fields: ['owner_id', 'folder_id', 'created_at'] },
      { name: 'mkt_asset_company_folder_idx', fields: ['company_id', 'folder_id', 'created_at'] },
    ],
  }
);

export default MarketingAsset;
