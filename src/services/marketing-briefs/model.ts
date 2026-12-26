import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';

export interface MarketingBriefAttributes {
  id: string;
  brand_name: string;
  description: string | null; // brand, produk, dan keunggulannya
  target_audience: string | null; // teks bebas, mis. "wanita 20-35, Jabodetabek, suka kopi"
  brand_colors: string[]; // hex, mis. "#4e5bd6"
  hashtags: string[];
  notes: string | null; // catatan untuk AI: klaim yang boleh, kata terlarang, wajib disebut
  version: number; // naik setiap isi brief berubah
  is_active: boolean; // false = tidak dipakai AI, tapi tetap tersimpan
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

export interface MarketingBriefCreationAttributes
  extends Optional<
    MarketingBriefAttributes,
    | 'id'
    | 'description'
    | 'target_audience'
    | 'brand_colors'
    | 'hashtags'
    | 'notes'
    | 'version'
    | 'is_active'
    | 'deleted_at'
    | 'deleted_by'
  > {}

class MarketingBrief
  extends Model<MarketingBriefAttributes, MarketingBriefCreationAttributes>
  implements MarketingBriefAttributes
{
  declare id: string;
  declare brand_name: string;
  declare description: string | null;
  declare target_audience: string | null;
  declare brand_colors: string[];
  declare hashtags: string[];
  declare notes: string | null;
  declare version: number;
  declare is_active: boolean;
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
    MarketingBrief.hasMany(models['MarketingBriefAsset'], {
      foreignKey: 'brief_id',
      sourceKey: 'id',
      as: 'assets',
      constraints: false,
    });
  }
}

MarketingBrief.init(
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
    },
    brand_name: {
      type: DataTypes.STRING(150),
      allowNull: false,
      validate: {
        notNull: { msg: 'Nama brand wajib diisi' },
        notEmpty: { msg: 'Nama brand tidak boleh kosong' },
      },
    },
    description: {
      type: DataTypes.TEXT,
      allowNull: true,
      defaultValue: null,
    },
    target_audience: {
      type: DataTypes.TEXT,
      allowNull: true,
      defaultValue: null,
    },
    brand_colors: {
      type: DataTypes.JSONB,
      allowNull: false,
      defaultValue: [],
    },
    hashtags: {
      type: DataTypes.JSONB,
      allowNull: false,
      defaultValue: [],
    },
    notes: {
      type: DataTypes.TEXT,
      allowNull: true,
      defaultValue: null,
    },
    version: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 1,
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
    tableName: 'marketing_briefs',
    underscored: true,
    paranoid: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    deletedAt: 'deleted_at',
  }
);

export default MarketingBrief;
