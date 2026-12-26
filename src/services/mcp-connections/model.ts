import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';
import type { ApiKeyAccess } from '../api-keys/types';

// key   → x-api-key yang dibuat Owner di menu Luma MCP
// login → aplikasi AI yang diizinkan Owner lewat halaman login Luma (OAuth)
// api   → x-api-key untuk aplikasi luar, dibuat Owner di Profil. Tidak laku di MCP, dan sebaliknya
export type McpConnectionType = 'key' | 'login' | 'api';
export const MCP_CONNECTION_TYPES: McpConnectionType[] = ['key', 'login', 'api'];

export interface McpConnectionAttributes {
  id: string;
  name: string;
  type: McpConnectionType;
  secret_hash: string; // SHA-256 dari key, atau dari kode/refresh token yang sedang berlaku
  key_prefix: string | null; // awal key, supaya Owner bisa mengenali key-nya
  access: ApiKeyAccess | null; // izin per data; null di sambungan MCP = hanya membaca
  callback_id: string | null; // tugas terjadwal di AI itu yang dipanggil Luma; null = Owner menyuruhnya sendiri lewat chat
  callback_token: string | null; // terenkripsi
  callback_error: string | null; // sebab panggilan terakhir gagal, dibaca Owner di menu Luma MCP
  last_used_at: Date | null;
  expires_at: Date | null; // null = berlaku sampai diputuskan
  user_id: string;
  owner_id: string;
  created_at?: Date;
  created_by: string;
  updated_at?: Date;
  updated_by: string;
  deleted_at?: Date | null;
  deleted_by?: string | null;
}

export interface McpConnectionCreationAttributes
  extends Optional<McpConnectionAttributes, 'id' | 'key_prefix' | 'access' | 'callback_id' | 'callback_token' | 'callback_error' | 'last_used_at' | 'expires_at'> {}

class McpConnection
  extends Model<McpConnectionAttributes, McpConnectionCreationAttributes>
  implements McpConnectionAttributes
{
  declare id: string;
  declare name: string;
  declare type: McpConnectionType;
  declare secret_hash: string;
  declare key_prefix: string | null;
  declare access: ApiKeyAccess | null;
  declare callback_id: string | null;
  declare callback_token: string | null;
  declare callback_error: string | null;
  declare last_used_at: Date | null;
  declare expires_at: Date | null;
  declare user_id: string;
  declare owner_id: string;
  declare created_at: Date;
  declare created_by: string;
  declare updated_at: Date;
  declare updated_by: string;
  declare deleted_at: Date | null;
  declare deleted_by: string | null;
}

McpConnection.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    name: { type: DataTypes.STRING(100), allowNull: false },
    type: { type: DataTypes.STRING(20), allowNull: false, validate: { isIn: [MCP_CONNECTION_TYPES] } },
    secret_hash: { type: DataTypes.STRING(64), allowNull: false },
    key_prefix: { type: DataTypes.STRING(16), allowNull: true, defaultValue: null },
    access: { type: DataTypes.JSONB, allowNull: true, defaultValue: null },
    callback_id: { type: DataTypes.STRING(100), allowNull: true, defaultValue: null },
    callback_token: { type: DataTypes.TEXT, allowNull: true, defaultValue: null },
    callback_error: { type: DataTypes.STRING(255), allowNull: true, defaultValue: null },
    last_used_at: { type: DataTypes.DATE, allowNull: true, defaultValue: null },
    expires_at: { type: DataTypes.DATE, allowNull: true, defaultValue: null },
    user_id: { type: DataTypes.UUID, allowNull: false },
    owner_id: { type: DataTypes.UUID, allowNull: false },
    created_by: { type: DataTypes.STRING(255), allowNull: false },
    updated_by: { type: DataTypes.STRING(255), allowNull: false },
    deleted_by: { type: DataTypes.STRING(255), allowNull: true, defaultValue: null },
  },
  {
    sequelize,
    tableName: 'mcp_connections',
    underscored: true,
    paranoid: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    deletedAt: 'deleted_at',
    // rahasia tidak pernah ikut terbaca, apalagi terkirim ke FE
    defaultScope: { attributes: { exclude: ['secret_hash', 'callback_token'] } },
    scopes: { withCallbackToken: { attributes: { exclude: ['secret_hash'] } } },
    indexes: [
      { name: 'mcp_connections_secret_unique', unique: true, fields: ['secret_hash'] },
      { name: 'mcp_connections_owner_idx', fields: ['owner_id'], where: { deleted_at: null } },
    ],
  }
);

export default McpConnection;
