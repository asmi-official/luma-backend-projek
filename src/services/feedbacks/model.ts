import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';

// tipe laporan yang dipilih pengguna di form "Tambah Feedback"
export type FeedbackType = 'bug' | 'technical' | 'feature' | 'other';
export const FEEDBACK_TYPES: FeedbackType[] = ['bug', 'technical', 'feature', 'other'];

// status laporan:
// - submitted   : Diajukan, baru dikirim pengguna
// - reviewing   : Ditinjau tim
// - in_progress : Diproses (sedang diperbaiki / dikembangkan)
// - resolved    : Selesai
// - rejected    : Tidak Dilanjutkan
export type FeedbackStatus = 'submitted' | 'reviewing' | 'in_progress' | 'resolved' | 'rejected';
export const FEEDBACK_STATUSES: FeedbackStatus[] = ['submitted', 'reviewing', 'in_progress', 'resolved', 'rejected'];

export interface FeedbackAttributes {
  id: string;
  feedback_number: string;      // nomor laporan, digenerate server lewat naming-series
  type: FeedbackType;
  title: string;
  module: string;               // modul terkait, mis. "Kasir / POS", "Inventory"
  details: string;
  status: FeedbackStatus;
  // lampiran (tangkapan layar / PDF) dari documents service, plus snapshot nama, tipe & ukurannya
  attachment_id?: string | null;
  attachment_url?: string | null;
  attachment_name?: string | null;
  attachment_type?: string | null;
  attachment_size?: number | null;
  reporter_name: string;        // nama pelapor saat laporan dibuat (snapshot)
  user_id: string;
  owner_id: string;
  created_at?: Date;
  created_by: string;
  updated_at?: Date;
  updated_by: string;
  deleted_at?: Date | null;
  deleted_by?: string | null;
}

export interface FeedbackCreationAttributes
  extends Optional<
    FeedbackAttributes,
    | 'id'
    | 'status'
    | 'attachment_id'
    | 'attachment_url'
    | 'attachment_name'
    | 'attachment_type'
    | 'attachment_size'
    | 'deleted_at'
    | 'deleted_by'
  > {}

class Feedback extends Model<FeedbackAttributes, FeedbackCreationAttributes> implements FeedbackAttributes {
  declare id: string;
  declare feedback_number: string;
  declare type: FeedbackType;
  declare title: string;
  declare module: string;
  declare details: string;
  declare status: FeedbackStatus;
  declare attachment_id: string | null;
  declare attachment_url: string | null;
  declare attachment_name: string | null;
  declare attachment_type: string | null;
  declare attachment_size: number | null;
  declare reporter_name: string;
  declare user_id: string;
  declare owner_id: string;
  declare created_at: Date;
  declare created_by: string;
  declare updated_at: Date;
  declare updated_by: string;
  declare deleted_at: Date | null;
  declare deleted_by: string | null;

  // dipanggil loader di databases/index.ts setelah semua model ter-import.
  // model diakses lewat parameter `models`, bukan import, supaya tidak circular
  static associate(models: Record<string, any>): void {
    // constraints: false → asosiasi hanya untuk include/query, foreign key dikelola lewat migration
    Feedback.hasMany(models['FeedbackStatusHistory'], {
      foreignKey: 'feedback_id',
      sourceKey: 'id',
      as: 'histories',
      constraints: false,
    });

    Feedback.hasMany(models['FeedbackResponse'], {
      foreignKey: 'feedback_id',
      sourceKey: 'id',
      as: 'responses',
      constraints: false,
    });
  }
}

Feedback.init(
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
    },
    feedback_number: {
      type: DataTypes.STRING(100),
      allowNull: false,
      validate: {
        notNull: { msg: 'Nomor laporan wajib diisi' },
        notEmpty: { msg: 'Nomor laporan tidak boleh kosong' },
      },
    },
    type: {
      type: DataTypes.STRING(20),
      allowNull: false,
      validate: {
        notNull: { msg: 'Tipe laporan wajib diisi' },
        isIn: { args: [FEEDBACK_TYPES], msg: 'Tipe laporan harus bug, technical, feature, atau other' },
      },
    },
    title: {
      type: DataTypes.STRING(150),
      allowNull: false,
      validate: {
        notNull: { msg: 'Judul laporan wajib diisi' },
        notEmpty: { msg: 'Judul laporan tidak boleh kosong' },
        len: { args: [1, 150], msg: 'Judul laporan maksimal 150 karakter' },
      },
    },
    module: {
      type: DataTypes.STRING(100),
      allowNull: false,
      validate: {
        notNull: { msg: 'Modul terkait wajib diisi' },
        notEmpty: { msg: 'Modul terkait tidak boleh kosong' },
      },
    },
    details: {
      type: DataTypes.TEXT,
      allowNull: false,
      validate: {
        notNull: { msg: 'Detail laporan wajib diisi' },
        notEmpty: { msg: 'Detail laporan tidak boleh kosong' },
      },
    },
    status: {
      type: DataTypes.STRING(20),
      allowNull: false,
      defaultValue: 'submitted',
      validate: {
        isIn: { args: [FEEDBACK_STATUSES], msg: 'Status laporan tidak valid' },
      },
    },
    attachment_id: {
      type: DataTypes.STRING(255),
      allowNull: true,
      defaultValue: null,
    },
    attachment_url: {
      type: DataTypes.STRING(255),
      allowNull: true,
      defaultValue: null,
    },
    attachment_name: {
      type: DataTypes.STRING(255),
      allowNull: true,
      defaultValue: null,
    },
    attachment_type: {
      type: DataTypes.STRING(100),
      allowNull: true,
      defaultValue: null,
    },
    attachment_size: {
      type: DataTypes.INTEGER,
      allowNull: true,
      defaultValue: null,
    },
    reporter_name: {
      type: DataTypes.STRING(255),
      allowNull: false,
    },
    user_id: {
      type: DataTypes.UUID,
      allowNull: false,
      validate: {
        notNull: { msg: 'User ID wajib diisi' },
        isUUID: { args: 4, msg: 'User ID harus berupa UUID valid' },
      },
    },
    owner_id: {
      type: DataTypes.UUID,
      allowNull: false,
      validate: {
        notNull: { msg: 'Owner ID wajib diisi' },
        isUUID: { args: 4, msg: 'Owner ID harus berupa UUID valid' },
      },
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
    tableName: 'feedbacks',
    underscored: true,
    paranoid: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    deletedAt: 'deleted_at',
    indexes: [
      // nama index ditulis manual & pendek supaya tidak kena batas 63 karakter postgres
      {
        name: 'feedbacks_owner_number_unique',
        unique: true,
        fields: ['owner_id', 'feedback_number'],
        where: { deleted_at: null },
      },
      { name: 'feedbacks_owner_created_idx', fields: ['owner_id', 'created_at'] },
    ],
  }
);

export default Feedback;
