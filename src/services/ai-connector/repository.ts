import { Transaction } from 'sequelize';
import AIConnectorCredential, {
  AIConnectorCredentialAttributes,
  AIConnectorCredentialCreationAttributes,
} from './model';

// tanpa key (defaultScope): aman untuk response
export const findCredentialByOwner = async (owner_id: string, t?: Transaction) => {
  return AIConnectorCredential.findOne({ where: { owner_id }, transaction: t });
};

// dengan key terenkripsi: hanya untuk memanggil middleware — jangan dikirim ke client
export const findCredentialWithKey = async (owner_id: string, t?: Transaction) => {
  return AIConnectorCredential.scope('withKey').findOne({ where: { owner_id }, transaction: t });
};

export const createCredential = async (data: AIConnectorCredentialCreationAttributes, t?: Transaction) => {
  return AIConnectorCredential.create(data, { transaction: t });
};

export const updateCredential = async (id: string, data: Partial<AIConnectorCredentialAttributes>, t?: Transaction) => {
  return AIConnectorCredential.update(data, { where: { id }, transaction: t });
};

export const deleteCredential = async (id: string, deleted_by: string, t?: Transaction) => {
  await AIConnectorCredential.update({ deleted_by }, { where: { id }, transaction: t });
  return AIConnectorCredential.destroy({ where: { id }, transaction: t });
};
