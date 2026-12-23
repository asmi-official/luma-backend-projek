import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';

// satu obrolan dengan Chat AI; isinya ada di ai_chat_messages
export interface AIChatAttributes {
  id: string;
  title: string;
  summary?: string | null;  // ringkasan bagian lama obrolan, dikirim ke AI sebagai gantinya
  summarized_until?: Date | null;  // created_at pesan terakhir yang sudah masuk ringkasan
  user_id: string;
  owner_id: string;
  created_at?: Date;
  created_by: string;
  updated_at?: Date;
  updated_by: string;
  deleted_at?: Date | null;
  deleted_by?: string | null;
}

export interface AIChatCreationAttributes extends Optional<AIChatAttributes, 'id'> {}

class AIChat extends Model<AIChatAttributes, AIChatCreationAttributes> implements AIChatAttributes {
  declare id: string;
  declare title: string;
  declare summary: string | null;
  declare summarized_until: Date | null;
  declare user_id: string;
  declare owner_id: string;
  declare created_at: Date;
  declare created_by: string;
  declare updated_at: Date;
  declare updated_by: string;
  declare deleted_at: Date | null;
  declare deleted_by: string | null;
}

AIChat.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    title: { type: DataTypes.STRING(100), allowNull: false },
    summary: { type: DataTypes.TEXT, allowNull: true, defaultValue: null },
    summarized_until: { type: DataTypes.DATE, allowNull: true, defaultValue: null },
    user_id: { type: DataTypes.UUID, allowNull: false },
    owner_id: { type: DataTypes.UUID, allowNull: false },
    created_by: { type: DataTypes.STRING(255), allowNull: false },
    updated_by: { type: DataTypes.STRING(255), allowNull: false },
    deleted_by: { type: DataTypes.STRING(255), allowNull: true, defaultValue: null },
  },
  {
    sequelize,
    tableName: 'ai_chats',
    underscored: true,
    paranoid: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    deletedAt: 'deleted_at',
    indexes: [
      { name: 'ai_chats_owner_user_updated_idx', fields: ['owner_id', 'user_id', { name: 'updated_at', order: 'DESC' }], where: { deleted_at: null } },
    ],
  }
);

export default AIChat;
