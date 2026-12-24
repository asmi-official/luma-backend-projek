import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';

// own       → Owner menempel secret key akun web middleware-nya sendiri (sinkron dengan web middleware)
// automatic → Luma mendaftarkan akun middleware untuk bisnis ini dan membuat key-nya sendiri
export type CredentialSource = 'own' | 'automatic';
export const CREDENTIAL_SOURCES: CredentialSource[] = ['own', 'automatic'];

export interface AIConnectorCredentialAttributes {
  id: string;
  api_key: string; // TERENKRIPSI: secret key (msk_...) dari halaman Profil web middleware
  key_prefix: string; // awal key, mis. "msk_Ab12Cd34", supaya Owner bisa mengenali key-nya
  source: CredentialSource;
  account_email: string | null; // akun otomatis saja
  account_password: string | null; // akun otomatis saja, TERENKRIPSI
  is_connected: boolean;
  last_error: string | null;
  last_checked_at: Date | null;
  trial_chats: number; // jawaban 9Router bawaan Luma yang sudah terpakai, lihat trial.ts
  trial_insights: number;
  user_id: string;
  owner_id: string;
  created_at?: Date;
  created_by: string;
  updated_at?: Date;
  updated_by: string;
  deleted_at?: Date | null;
  deleted_by?: string | null;
}

export interface AIConnectorCredentialCreationAttributes
  extends Optional<
    AIConnectorCredentialAttributes,
    | 'id'
    | 'source'
    | 'account_email'
    | 'account_password'
    | 'is_connected'
    | 'last_error'
    | 'last_checked_at'
    | 'trial_chats'
    | 'trial_insights'
    | 'deleted_at'
    | 'deleted_by'
  > {}

class AIConnectorCredential
  extends Model<AIConnectorCredentialAttributes, AIConnectorCredentialCreationAttributes>
  implements AIConnectorCredentialAttributes
{
  declare id: string;
  declare api_key: string;
  declare key_prefix: string;
  declare source: CredentialSource;
  declare account_email: string | null;
  declare account_password: string | null;
  declare is_connected: boolean;
  declare last_error: string | null;
  declare last_checked_at: Date | null;
  declare trial_chats: number;
  declare trial_insights: number;
  declare user_id: string;
  declare owner_id: string;
  declare created_at: Date;
  declare created_by: string;
  declare updated_at: Date;
  declare updated_by: string;
  declare deleted_at: Date | null;
  declare deleted_by: string | null;
}

AIConnectorCredential.init(
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
    },
    // disimpan TERENKRIPSI, pakai TEXT karena ciphertext lebih panjang dari aslinya
    api_key: {
      type: DataTypes.TEXT,
      allowNull: false,
      validate: {
        notNull: { msg: 'Secret key wajib diisi' },
        notEmpty: { msg: 'Secret key tidak boleh kosong' },
      },
    },
    key_prefix: {
      type: DataTypes.STRING(16),
      allowNull: false,
    },
    // pakai STRING + isIn, bukan ENUM: menambah nilai ENUM lewat sync({ alter: true }) sering gagal di postgres
    source: {
      type: DataTypes.STRING(20),
      allowNull: false,
      defaultValue: 'own',
      validate: {
        isIn: { args: [CREDENTIAL_SOURCES], msg: `Sumber key harus salah satu dari: ${CREDENTIAL_SOURCES.join(', ')}` },
      },
    },
    account_email: {
      type: DataTypes.STRING(255),
      allowNull: true,
      defaultValue: null,
    },
    account_password: {
      type: DataTypes.TEXT,
      allowNull: true,
      defaultValue: null,
    },
    is_connected: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: true,
    },
    last_error: {
      type: DataTypes.TEXT,
      allowNull: true,
      defaultValue: null,
    },
    last_checked_at: {
      type: DataTypes.DATE,
      allowNull: true,
      defaultValue: null,
    },
    trial_chats: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    trial_insights: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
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
    tableName: 'ai_connector_credentials',
    underscored: true,
    paranoid: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    deletedAt: 'deleted_at',
    // key & password akun otomatis tidak pernah ikut terkirim ke FE
    defaultScope: {
      attributes: { exclude: ['api_key', 'account_password'] },
    },
    scopes: {
      withKey: {},
    },
    indexes: [
      {
        name: 'ai_connector_credentials_owner_unique',
        unique: true,
        fields: ['owner_id'],
        where: { deleted_at: null },
      },
    ],
  }
);

export default AIConnectorCredential;
