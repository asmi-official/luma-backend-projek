import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';
import { FEEDBACK_STATUSES, type FeedbackStatus } from '../feedbacks/model';

// jejak perubahan status satu laporan — dasar timeline "Riwayat Status" di halaman Bantuan & Masukan.
// baris pertama (submitted) dibuat saat laporan dikirim; status berikutnya diisi Tim Dukungan LUMA
export interface FeedbackStatusHistoryAttributes {
  id: string;
  feedback_id: string;
  status: FeedbackStatus;
  note?: string | null;         // keterangan singkat, mis. "Tim kami sedang menyiapkan perbaikan."
  user_id?: string | null;      // null kalau diubah oleh tim internal di luar tenant
  owner_id: string;
  created_at?: Date;
  created_by: string;
  updated_at?: Date;
  updated_by: string;
  deleted_at?: Date | null;
  deleted_by?: string | null;
}

export interface FeedbackStatusHistoryCreationAttributes
  extends Optional<FeedbackStatusHistoryAttributes, 'id' | 'note' | 'user_id' | 'deleted_at' | 'deleted_by'> {}

class FeedbackStatusHistory
  extends Model<FeedbackStatusHistoryAttributes, FeedbackStatusHistoryCreationAttributes>
  implements FeedbackStatusHistoryAttributes
{
  declare id: string;
  declare feedback_id: string;
  declare status: FeedbackStatus;
  declare note: string | null;
  declare user_id: string | null;
  declare owner_id: string;
  declare created_at: Date;
  declare created_by: string;
  declare updated_at: Date;
  declare updated_by: string;
  declare deleted_at: Date | null;
  declare deleted_by: string | null;
}

FeedbackStatusHistory.init(
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
    },
    feedback_id: {
      type: DataTypes.UUID,
      allowNull: false,
    },
    status: {
      type: DataTypes.STRING(20),
      allowNull: false,
      validate: {
        isIn: { args: [FEEDBACK_STATUSES], msg: 'Status laporan tidak valid' },
      },
    },
    note: {
      type: DataTypes.TEXT,
      allowNull: true,
      defaultValue: null,
    },
    user_id: {
      type: DataTypes.UUID,
      allowNull: true,
      defaultValue: null,
    },
    owner_id: {
      type: DataTypes.UUID,
      allowNull: false,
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
    tableName: 'feedback_status_histories',
    underscored: true,
    paranoid: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    deletedAt: 'deleted_at',
    indexes: [{ name: 'feedback_status_histories_feedback_idx', fields: ['feedback_id'] }],
  }
);

export default FeedbackStatusHistory;
