import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';

export interface PasswordResetAttributes {
  id: string;
  code_hash: string;
  attempts: number; // tebakan yang salah
  expires_at: Date;
  created_at: Date;
  user_id: string;
}

export interface PasswordResetCreationAttributes extends Optional<PasswordResetAttributes, 'id' | 'attempts' | 'created_at'> {}

class PasswordReset extends Model<PasswordResetAttributes, PasswordResetCreationAttributes> implements PasswordResetAttributes {
  declare id: string;
  declare code_hash: string;
  declare attempts: number;
  declare expires_at: Date;
  declare created_at: Date;
  declare user_id: string;
}

PasswordReset.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    code_hash: { type: DataTypes.STRING(255), allowNull: false },
    attempts: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    expires_at: { type: DataTypes.DATE, allowNull: false },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    user_id: { type: DataTypes.UUID, allowNull: false },
  },
  { sequelize, tableName: 'password_resets', underscored: true, timestamps: false }
);

export default PasswordReset;
