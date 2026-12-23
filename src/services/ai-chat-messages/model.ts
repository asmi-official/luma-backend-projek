import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';

// satu baris = satu tanya jawab dengan Chat AI
export interface AIChatMessageAttributes {
  id: string;
  chat_id: string;
  question: string;
  attachments?: string[];  // nama lampiran; file-nya tidak disimpan di server
  answer: string;  // persis yang ditulis AI, termasuk tag <file>
  user_id: string;
  owner_id: string;
  created_at?: Date;
  created_by: string;
  updated_at?: Date;
  updated_by: string;
  deleted_at?: Date | null;
  deleted_by?: string | null;
}

export interface AIChatMessageCreationAttributes extends Optional<AIChatMessageAttributes, 'id'> {}

class AIChatMessage extends Model<AIChatMessageAttributes, AIChatMessageCreationAttributes> implements AIChatMessageAttributes {
  declare id: string;
  declare chat_id: string;
  declare question: string;
  declare attachments: string[];
  declare answer: string;
  declare user_id: string;
  declare owner_id: string;
  declare created_at: Date;
  declare created_by: string;
  declare updated_at: Date;
  declare updated_by: string;
  declare deleted_at: Date | null;
  declare deleted_by: string | null;
}

AIChatMessage.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    chat_id: { type: DataTypes.UUID, allowNull: false },
    question: { type: DataTypes.TEXT, allowNull: false },
    attachments: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
    answer: { type: DataTypes.TEXT, allowNull: false },
    user_id: { type: DataTypes.UUID, allowNull: false },
    owner_id: { type: DataTypes.UUID, allowNull: false },
    created_by: { type: DataTypes.STRING(255), allowNull: false },
    updated_by: { type: DataTypes.STRING(255), allowNull: false },
    deleted_by: { type: DataTypes.STRING(255), allowNull: true, defaultValue: null },
  },
  {
    sequelize,
    tableName: 'ai_chat_messages',
    underscored: true,
    paranoid: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    deletedAt: 'deleted_at',
    indexes: [
      { name: 'ai_chat_messages_chat_created_idx', fields: ['chat_id', { name: 'created_at', order: 'DESC' }] },
      { name: 'ai_chat_messages_owner_idx', fields: ['owner_id'] },
    ],
  }
);

export default AIChatMessage;
