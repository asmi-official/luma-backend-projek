import { DataTypes, Model, Op, Optional } from 'sequelize';
import sequelize from '../../databases';

// api    → Luma memposting sendiri lewat API platform (butuh token)
// manual → Luma menyiapkan konten, pemilik mengunggahnya sendiri (mis. TikTok sebelum izin disetujui)
export type PublishMode = 'api' | 'manual';
export const PUBLISH_MODES: PublishMode[] = ['api', 'manual'];

// connected → siap dipakai, expired → token habis, perlu hubungkan ulang, error → ditolak platform
export type SocialAccountStatus = 'connected' | 'expired' | 'error';
export const SOCIAL_ACCOUNT_STATUSES: SocialAccountStatus[] = ['connected', 'expired', 'error'];

export interface MarketingSocialAccountAttributes {
  id: string;
  platform_id: string; // FK ke flex_params (type_param = SOCIAL_PLATFORMS)
  account_name: string;
  username: string | null;
  avatar_url: string | null;
  external_id: string | null; // id akun di platform: IG user id, Page id, open_id TikTok
  access_token: string | null; // TERENKRIPSI
  refresh_token: string | null; // TERENKRIPSI
  token_expires_at: Date | null;
  scopes: string | null;
  publish_mode: PublishMode;
  status: SocialAccountStatus;
  last_error: string | null;
  is_active: boolean; // false = diabaikan saat posting otomatis
  last_checked_at: Date | null;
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

export interface MarketingSocialAccountCreationAttributes
  extends Optional<
    MarketingSocialAccountAttributes,
    | 'id'
    | 'username'
    | 'avatar_url'
    | 'external_id'
    | 'access_token'
    | 'refresh_token'
    | 'token_expires_at'
    | 'scopes'
    | 'publish_mode'
    | 'status'
    | 'last_error'
    | 'is_active'
    | 'last_checked_at'
    | 'deleted_at'
    | 'deleted_by'
  > {}

class MarketingSocialAccount
  extends Model<MarketingSocialAccountAttributes, MarketingSocialAccountCreationAttributes>
  implements MarketingSocialAccountAttributes
{
  declare id: string;
  declare platform_id: string;
  declare account_name: string;
  declare username: string | null;
  declare avatar_url: string | null;
  declare external_id: string | null;
  declare access_token: string | null;
  declare refresh_token: string | null;
  declare token_expires_at: Date | null;
  declare scopes: string | null;
  declare publish_mode: PublishMode;
  declare status: SocialAccountStatus;
  declare last_error: string | null;
  declare is_active: boolean;
  declare last_checked_at: Date | null;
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
    MarketingSocialAccount.belongsTo(models['FlexParam'], {
      foreignKey: 'platform_id',
      targetKey: 'id',
      as: 'platform',
      constraints: false,
    });
  }
}

MarketingSocialAccount.init(
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
    },
    platform_id: {
      type: DataTypes.UUID,
      allowNull: false,
      validate: {
        notNull: { msg: 'Platform wajib diisi' },
        isUUID: { args: 4, msg: 'Platform harus berupa UUID valid' },
      },
    },
    account_name: {
      type: DataTypes.STRING(255),
      allowNull: false,
      validate: {
        notNull: { msg: 'Nama akun wajib diisi' },
        notEmpty: { msg: 'Nama akun tidak boleh kosong' },
      },
    },
    username: {
      type: DataTypes.STRING(255),
      allowNull: true,
      defaultValue: null,
    },
    avatar_url: {
      type: DataTypes.TEXT,
      allowNull: true,
      defaultValue: null,
    },
    external_id: {
      type: DataTypes.STRING(255),
      allowNull: true,
      defaultValue: null,
    },
    // token disimpan TERENKRIPSI (AES-256-GCM), pakai TEXT karena ciphertext lebih panjang dari aslinya
    access_token: {
      type: DataTypes.TEXT,
      allowNull: true,
      defaultValue: null,
    },
    refresh_token: {
      type: DataTypes.TEXT,
      allowNull: true,
      defaultValue: null,
    },
    token_expires_at: {
      type: DataTypes.DATE,
      allowNull: true,
      defaultValue: null,
    },
    scopes: {
      type: DataTypes.TEXT,
      allowNull: true,
      defaultValue: null,
    },
    // pakai STRING + isIn, bukan ENUM: menambah nilai ENUM lewat sync({ alter: true }) sering gagal di postgres
    publish_mode: {
      type: DataTypes.STRING(20),
      allowNull: false,
      defaultValue: 'manual',
      validate: {
        isIn: { args: [PUBLISH_MODES], msg: `Cara tayang harus salah satu dari: ${PUBLISH_MODES.join(', ')}` },
      },
    },
    status: {
      type: DataTypes.STRING(20),
      allowNull: false,
      defaultValue: 'connected',
      validate: {
        isIn: { args: [SOCIAL_ACCOUNT_STATUSES], msg: `Status harus salah satu dari: ${SOCIAL_ACCOUNT_STATUSES.join(', ')}` },
      },
    },
    last_error: {
      type: DataTypes.TEXT,
      allowNull: true,
      defaultValue: null,
    },
    // false = akun diabaikan saat posting otomatis, tapi tetap tersimpan
    is_active: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: true,
    },
    last_checked_at: {
      type: DataTypes.DATE,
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
    tableName: 'marketing_social_accounts',
    underscored: true,
    paranoid: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    deletedAt: 'deleted_at',
    // token tidak pernah ikut terkirim ke FE
    defaultScope: {
      attributes: { exclude: ['access_token', 'refresh_token'] },
    },
    scopes: {
      withTokens: {},
    },
    indexes: [
      // nama index ditulis manual & pendek supaya tidak kena batas 63 karakter postgres
      {
        name: 'mkt_social_company_external_unique',
        unique: true,
        fields: ['company_id', 'platform_id', 'external_id'],
        where: { deleted_at: null, external_id: { [Op.ne]: null } },
      },
      { name: 'mkt_social_owner_platform_idx', fields: ['owner_id', 'platform_id'] },
      { name: 'mkt_social_company_platform_idx', fields: ['company_id', 'platform_id'] },
      // dipakai worker auto-refresh untuk mencari token yang hampir habis
      {
        name: 'mkt_social_token_expires_idx',
        fields: ['token_expires_at'],
        where: { deleted_at: null, access_token: { [Op.ne]: null } },
      },
    ],
  }
);

export default MarketingSocialAccount;
