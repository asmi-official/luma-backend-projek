import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';
import type { PostInsights } from '../../clients/meta-insights';
import type { TikTokSettings } from './tiktok-settings';

/**
 * Tahap posting satu tayang di satu akun:
 *   pending    → menunggu jam tayang (konten bisa masih dibuat / menunggu persetujuan: lihat status konten)
 *   publishing → sedang diposting worker
 *   published  → sudah tayang (external_post_id & permalink terisi bila platform memberikannya)
 *   failed     → platform menolak; bisa dicoba ulang
 *   skipped    → dilewati: konten belum disetujui / gagal dibuat sampai jam tayang, atau terlambat terlalu lama
 *   cancelled  → dibatalkan pengguna (tidak dibuat ulang perencana; tayang yang dibuang karena jadwal diubah dihapus)
 *   manual     → akun mode manual / platform belum bisa diposting otomatis: pemilik mengunggah sendiri
 */
export type PublicationStatus = 'pending' | 'publishing' | 'published' | 'failed' | 'skipped' | 'cancelled' | 'manual';
export const PUBLICATION_STATUSES: PublicationStatus[] = ['pending', 'publishing', 'published', 'failed', 'skipped', 'cancelled', 'manual'];

export interface MarketingPublicationAttributes {
  id: string;
  schedule_id: string | null; // kosong = konten dibuat sendiri dari menu Konten (tanpa jadwal)
  content_id: string | null;
  social_account_id: string;
  scheduled_at: Date;
  status: PublicationStatus;
  external_post_id: string | null;
  permalink: string | null;
  error: string | null;
  attempts: number;
  published_at: Date | null;
  insights: PostInsights | null; // hasil postingan di platform, diperbarui worker marketing-audience
  insights_at: Date | null;
  tiktok_settings: TikTokSettings | null; // pilihan pengguna untuk posting TikTok; kosong = belum disetujui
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

export interface MarketingPublicationCreationAttributes
  extends Optional<
    MarketingPublicationAttributes,
    | 'id'
    | 'schedule_id'
    | 'content_id'
    | 'status'
    | 'external_post_id'
    | 'permalink'
    | 'error'
    | 'attempts'
    | 'published_at'
    | 'insights'
    | 'insights_at'
    | 'tiktok_settings'
    | 'deleted_at'
    | 'deleted_by'
  > {}

class MarketingPublication
  extends Model<MarketingPublicationAttributes, MarketingPublicationCreationAttributes>
  implements MarketingPublicationAttributes
{
  declare id: string;
  declare schedule_id: string | null;
  declare content_id: string | null;
  declare social_account_id: string;
  declare scheduled_at: Date;
  declare status: PublicationStatus;
  declare external_post_id: string | null;
  declare permalink: string | null;
  declare error: string | null;
  declare attempts: number;
  declare published_at: Date | null;
  declare insights: PostInsights | null;
  declare insights_at: Date | null;
  declare tiktok_settings: TikTokSettings | null;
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
    MarketingPublication.belongsTo(models['MarketingSchedule'], { foreignKey: 'schedule_id', targetKey: 'id', as: 'schedule', constraints: false });
    MarketingPublication.belongsTo(models['MarketingContent'], { foreignKey: 'content_id', targetKey: 'id', as: 'content', constraints: false });
    MarketingPublication.belongsTo(models['MarketingSocialAccount'], {
      foreignKey: 'social_account_id',
      targetKey: 'id',
      as: 'account',
      constraints: false,
    });
  }
}

MarketingPublication.init(
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
    },
    schedule_id: {
      type: DataTypes.UUID,
      allowNull: true,
      defaultValue: null,
    },
    content_id: {
      type: DataTypes.UUID,
      allowNull: true,
      defaultValue: null,
    },
    social_account_id: {
      type: DataTypes.UUID,
      allowNull: false,
    },
    scheduled_at: {
      type: DataTypes.DATE,
      allowNull: false,
    },
    status: {
      type: DataTypes.STRING(20),
      allowNull: false,
      defaultValue: 'pending',
      validate: {
        isIn: { args: [PUBLICATION_STATUSES], msg: `Status harus salah satu dari: ${PUBLICATION_STATUSES.join(', ')}` },
      },
    },
    external_post_id: {
      type: DataTypes.STRING(255),
      allowNull: true,
      defaultValue: null,
    },
    permalink: {
      type: DataTypes.TEXT,
      allowNull: true,
      defaultValue: null,
    },
    error: {
      type: DataTypes.TEXT,
      allowNull: true,
      defaultValue: null,
    },
    attempts: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 0,
    },
    published_at: {
      type: DataTypes.DATE,
      allowNull: true,
      defaultValue: null,
    },
    insights: {
      type: DataTypes.JSONB,
      allowNull: true,
      defaultValue: null,
    },
    insights_at: {
      type: DataTypes.DATE,
      allowNull: true,
      defaultValue: null,
    },
    tiktok_settings: {
      type: DataTypes.JSONB,
      allowNull: true,
      defaultValue: null,
    },
    user_id: {
      type: DataTypes.UUID,
      allowNull: false,
    },
    owner_id: {
      type: DataTypes.UUID,
      allowNull: false,
    },
    company_id: {
      type: DataTypes.UUID,
      allowNull: true,
    },
    created_by: {
      type: DataTypes.STRING(255),
      allowNull: false,
    },
    updated_by: {
      type: DataTypes.STRING(255),
      allowNull: false,
    },
    deleted_by: {
      type: DataTypes.STRING(255),
      allowNull: true,
      defaultValue: null,
    },
  },
  {
    sequelize,
    tableName: 'marketing_publications',
    underscored: true,
    paranoid: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    deletedAt: 'deleted_at',
  }
);

export default MarketingPublication;
