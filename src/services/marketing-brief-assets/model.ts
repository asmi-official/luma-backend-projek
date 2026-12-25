import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';

// logo & foto_produk dikirim ke pembuat gambar sebagai bahan yang tampil apa adanya (botol/label/logo tidak
// digambar ulang). contoh_gaya: poster brand sendiri yang ditiru gayanya di semua konten brief ini.
// Referensi gaya dari luar disimpan di Pustaka Aset, bukan di brief
export type BriefAssetKind = 'logo' | 'foto_produk' | 'contoh_gaya';
export const BRIEF_ASSET_KINDS: BriefAssetKind[] = ['logo', 'foto_produk', 'contoh_gaya'];

// ref_type file aset di tabel files (service documents)
export const BRIEF_ASSET_FILE_REF_TYPE = 'FILE_MARKETING_BRIEF_ASSET';

export interface MarketingBriefAssetAttributes {
  id: string;
  brief_id: string;
  kind: BriefAssetKind;
  name: string | null;
  product_id: string | null; // diisi bila fotonya diambil dari Produk Luma
  file_id: string | null; // id di tabel files
  file_url: string;
  position: number; // urutan tampil
  is_active: boolean;
  user_id: string;
  owner_id: string;
  created_at?: Date;
  created_by: string;
  updated_at?: Date;
  updated_by: string;
  deleted_at?: Date | null;
  deleted_by?: string | null;
}

export interface MarketingBriefAssetCreationAttributes
  extends Optional<
    MarketingBriefAssetAttributes,
    'id' | 'name' | 'product_id' | 'file_id' | 'position' | 'is_active' | 'deleted_at' | 'deleted_by'
  > {}

class MarketingBriefAsset
  extends Model<MarketingBriefAssetAttributes, MarketingBriefAssetCreationAttributes>
  implements MarketingBriefAssetAttributes
{
  declare id: string;
  declare brief_id: string;
  declare kind: BriefAssetKind;
  declare name: string | null;
  declare product_id: string | null;
  declare file_id: string | null;
  declare file_url: string;
  declare position: number;
  declare is_active: boolean;
  declare user_id: string;
  declare owner_id: string;
  declare created_at: Date;
  declare created_by: string;
  declare updated_at: Date;
  declare updated_by: string;
  declare deleted_at: Date | null;
  declare deleted_by: string | null;

  static associate(models: Record<string, any>): void {
    // constraints: false → asosiasi hanya untuk include/query, foreign key dikelola lewat migration
    MarketingBriefAsset.belongsTo(models['MarketingBrief'], {
      foreignKey: 'brief_id',
      targetKey: 'id',
      as: 'brief',
      constraints: false,
    });

    MarketingBriefAsset.belongsTo(models['Product'], {
      foreignKey: 'product_id',
      targetKey: 'id',
      as: 'product',
      constraints: false,
    });
  }
}

MarketingBriefAsset.init(
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
    },
    brief_id: {
      type: DataTypes.UUID,
      allowNull: false,
      validate: {
        notNull: { msg: 'Brief ID wajib diisi' },
      },
    },
    kind: {
      type: DataTypes.STRING(30),
      allowNull: false,
      validate: {
        isIn: { args: [BRIEF_ASSET_KINDS], msg: `Jenis aset harus salah satu dari: ${BRIEF_ASSET_KINDS.join(', ')}` },
      },
    },
    name: {
      type: DataTypes.STRING(150),
      allowNull: true,
      defaultValue: null,
    },
    product_id: {
      type: DataTypes.UUID,
      allowNull: true,
      defaultValue: null,
    },
    file_id: {
      type: DataTypes.UUID,
      allowNull: true,
      defaultValue: null,
    },
    file_url: {
      type: DataTypes.TEXT,
      allowNull: false,
      validate: {
        notNull: { msg: 'File aset wajib diisi' },
      },
    },
    position: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 0,
    },
    is_active: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: true,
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
    tableName: 'marketing_brief_assets',
    underscored: true,
    paranoid: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    deletedAt: 'deleted_at',
    indexes: [{ name: 'mkt_brief_asset_brief_idx', fields: ['brief_id', 'position'] }],
  }
);

export default MarketingBriefAsset;
