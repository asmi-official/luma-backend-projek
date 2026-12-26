import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';

// tanggapan Tim Dukungan LUMA atas satu laporan — ditampilkan di "Tanggapan Tim" pada detail laporan
export interface FeedbackResponseAttributes {
  id: string;
  feedback_id: string;
  author_name: string;          // nama yang tampil, mis. "Tim Dukungan LUMA"
  message: string;
  user_id?: string | null;      // null kalau ditulis tim internal di luar tenant
  owner_id: string;
  created_at?: Date;
  created_by: string;
  updated_at?: Date;
  updated_by: string;
  deleted_at?: Date | null;
  deleted_by?: string | null;
}

export interface FeedbackResponseCreationAttributes
  extends Optional<FeedbackResponseAttributes, 'id' | 'user_id' | 'deleted_at' | 'deleted_by'> {}

class FeedbackResponse
  extends Model<FeedbackResponseAttributes, FeedbackResponseCreationAttributes>
  implements FeedbackResponseAttributes
{
  declare id: string;
  declare feedback_id: string;
  declare author_name: string;
  declare message: string;
  declare user_id: string | null;
  declare owner_id: string;
  declare created_at: Date;
  declare created_by: string;
  declare updated_at: Date;
  declare updated_by: string;
  declare deleted_at: Date | null;
  declare deleted_by: string | null;
}

FeedbackResponse.init(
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
    author_name: {
      type: DataTypes.STRING(255),
      allowNull: false,
    },
    message: {
      type: DataTypes.TEXT,
      allowNull: false,
      validate: {
        notEmpty: { msg: 'Tanggapan tidak boleh kosong' },
      },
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
    tableName: 'feedback_responses',
    underscored: true,
    paranoid: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    deletedAt: 'deleted_at',
    indexes: [{ name: 'feedback_responses_feedback_idx', fields: ['feedback_id'] }],
  }
);

export default FeedbackResponse;
