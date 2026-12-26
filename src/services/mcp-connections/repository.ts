import { Op, type Order, type Transaction } from 'sequelize';
import type { ApiKeyAccess } from '../api-keys/types';
import McpConnection, { McpConnectionCreationAttributes, McpConnectionType } from './model';

const LAST_USED_STEP_MS = 60_000;

const notExpired = () => ({ expires_at: { [Op.or]: [{ [Op.is]: null }, { [Op.gt]: new Date() }] } });

const NEWEST_FIRST: Order = [['created_at', 'DESC'], ['id', 'DESC']];

export const MCP_TYPES: McpConnectionType[] = ['key', 'login'];

export const findMcpConnectionsByOwner = (owner_id: string) =>
  McpConnection.findAll({ where: { owner_id, type: MCP_TYPES, ...notExpired() }, order: NEWEST_FIRST });

/** Yang kedaluwarsa ikut, supaya Owner tahu kenapa aplikasinya berhenti */
export const findApiKeysByOwner = (owner_id: string) =>
  McpConnection.findAll({ where: { owner_id, type: 'api' }, order: NEWEST_FIRST });

export const findConnectionByKeyHash = (secret_hash: string, type: 'key' | 'api') =>
  McpConnection.findOne({ where: { type, secret_hash, ...notExpired() } });

export const findLoginConnection = (id: string) =>
  McpConnection.findOne({ where: { type: 'login', id, ...notExpired() } });

export const findMcpConnectionById = (id: string, t?: Transaction) =>
  McpConnection.findOne({ where: { type: MCP_TYPES, id, ...notExpired() }, transaction: t });

export const findMcpConnectionWithToken = (id: string) =>
  McpConnection.scope('withCallbackToken').findOne({ where: { type: MCP_TYPES, id, ...notExpired() } });

export const updateCallback = async (
  id: string,
  owner_id: string,
  data: Pick<McpConnectionCreationAttributes, 'callback_id' | 'callback_token' | 'callback_error'>,
  updated_by: string
): Promise<boolean> => {
  const [count] = await McpConnection.update({ ...data, updated_by }, { where: { id, owner_id, type: MCP_TYPES } });
  return count === 1;
};

export const setCallbackError = (id: string, callback_error: string | null) =>
  McpConnection.update({ callback_error }, { where: { id } });

export const createConnection = (data: McpConnectionCreationAttributes) => McpConnection.create(data);

export const updateMcpAccess = async (id: string, owner_id: string, access: ApiKeyAccess, updated_by: string): Promise<boolean> => {
  const [count] = await McpConnection.update({ access, updated_by }, { where: { id, owner_id, type: MCP_TYPES } });
  return count === 1;
};

/**
 * Mengganti rahasia sambungan login. Hanya berhasil kalau rahasia lamanya masih yang berlaku, jadi kode dan
 * refresh token cuma bisa dipakai sekali walau dikirim bersamaan.
 */
export const rotateSecret = async (id: string, old_hash: string, secret_hash: string, expires_at: Date): Promise<boolean> => {
  const [count] = await McpConnection.update(
    { secret_hash, expires_at },
    { where: { id, type: 'login', secret_hash: old_hash, ...notExpired() } }
  );
  return count === 1;
};

/** Dicatat paling sering sekali semenit: satu pertanyaan ke AI bisa memanggil banyak tool */
export const touchConnection = async (connection: McpConnection): Promise<void> => {
  const limit = new Date(Date.now() - LAST_USED_STEP_MS);
  if (connection.last_used_at && connection.last_used_at > limit) return;
  await McpConnection.update({ last_used_at: new Date() }, { where: { id: connection.id }, silent: true });
};

export const deleteConnection = async (id: string, owner_id: string, deleted_by: string, type: McpConnectionType[]): Promise<boolean> => {
  await McpConnection.update({ deleted_by }, { where: { id, owner_id, type } });
  return (await McpConnection.destroy({ where: { id, owner_id, type } })) > 0;
};

/** Login yang tidak pernah diselesaikan atau sudah lama tidak dipakai */
export const deleteExpiredConnections = (owner_id: string) =>
  McpConnection.destroy({ where: { owner_id, type: 'login', expires_at: { [Op.lte]: new Date() } } });
