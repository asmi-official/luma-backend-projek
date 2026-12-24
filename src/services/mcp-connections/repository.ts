import { Op } from 'sequelize';
import McpConnection, { McpConnectionCreationAttributes } from './model';

const LAST_USED_STEP_MS = 60_000;

const notExpired = () => ({ expires_at: { [Op.or]: [{ [Op.is]: null }, { [Op.gt]: new Date() }] } });

export const findConnectionsByOwner = (owner_id: string) =>
  McpConnection.findAll({ where: { owner_id, ...notExpired() }, order: [['created_at', 'DESC'], ['id', 'DESC']] });

export const findConnectionByKeyHash = (secret_hash: string) =>
  McpConnection.findOne({ where: { type: 'key', secret_hash, ...notExpired() } });

export const findLoginConnection = (id: string) =>
  McpConnection.findOne({ where: { type: 'login', id, ...notExpired() } });

export const createConnection = (data: McpConnectionCreationAttributes) => McpConnection.create(data);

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

export const deleteConnection = async (id: string, owner_id: string, deleted_by: string): Promise<boolean> => {
  await McpConnection.update({ deleted_by }, { where: { id, owner_id } });
  return (await McpConnection.destroy({ where: { id, owner_id } })) > 0;
};

/** Login yang tidak pernah diselesaikan atau sudah lama tidak dipakai */
export const deleteExpiredConnections = (owner_id: string) =>
  McpConnection.destroy({ where: { owner_id, expires_at: { [Op.lte]: new Date() } } });
