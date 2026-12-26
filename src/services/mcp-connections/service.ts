import crypto from 'crypto';
import type { JwtPayload } from '../../utils/jwt';
import { isLumaMcpConfigured } from '../../clients/luma-mcp';
import { ForbiddenError, invalid, NotFoundError } from '../../utils/app-error';
import { getPublicBaseUrl } from '../../utils/public-url';
import { assertUuid } from '../../utils/quantity';
import { mcpAccessOf, moduleOptions, parseModules } from '../api-keys/access';
import type { ApiKeyAccess } from '../api-keys/types';
import { OWNER_ROLE } from '../users/model';
import { findUserById } from '../users/repository';
import type McpConnection from './model';
import {
  createConnection,
  deleteConnection,
  findConnectionByKeyHash,
  findMcpConnectionsByOwner,
  findLoginConnection,
  MCP_TYPES,
  touchConnection,
  updateMcpAccess,
} from './repository';
import { hashSecret, readMcpToken } from './tokens';
import type { CreateKeyInput, UpdateAccessInput, McpCaller, McpConnectionStatus, McpConnectionView } from './types';

const KEY_START = 'luma_';
const KEY_PREFIX_LENGTH = 12;
const NAME_MAX_LENGTH = 60;

export const MCP_PATH = '/mcp';

/** Alamat MCP yang ditempel di aplikasi AI. Null kalau server belum punya alamat publik */
export const getMcpUrl = (): string | null => {
  const base = getPublicBaseUrl();
  return base && `${base}${MCP_PATH}`;
};

// luma-mcp membuka data semua cabang, jadi hanya Owner yang boleh menyambungkan AI. Usaha Owner = user_id-nya
export const ownerOf = (requester: JwtPayload): string => {
  if (requester.role !== OWNER_ROLE) throw new ForbiddenError('Hanya Owner yang dapat menyambungkan AI ke data usaha');
  return requester.user_id;
};

const toView = (connection: McpConnection): McpConnectionView => {
  const { id, name, type, key_prefix, callback_id, callback_error, last_used_at, created_at } = connection;
  const { modules } = mcpAccessOf(connection);
  return { id, name, type, key_prefix, modules, has_callback: callback_id !== null, callback_error, last_used_at, created_at };
};

/** Tidak dipilih = AI hanya bisa membaca */
export const parseMcpAccess = (modules: unknown): ApiKeyAccess | null =>
  modules === undefined || modules === null ? null : { modules: parseModules(modules), branch_ids: null };

export const getMcpConnectionsService = async (requester: JwtPayload): Promise<McpConnectionStatus> => {
  const connections = await findMcpConnectionsByOwner(ownerOf(requester));
  return { url: isLumaMcpConfigured() ? getMcpUrl() : null, connections: connections.map(toView), modules: moduleOptions() };
};

export const parseKeyName = (value: unknown): string => {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name) throw invalid('name', 'Nama key wajib diisi');
  if (name.length > NAME_MAX_LENGTH) throw invalid('name', `Nama key maksimal ${NAME_MAX_LENGTH} karakter`);
  return name;
};

/** Key hanya ada di balasan ini; yang disimpan cuma hash-nya */
export const createMcpKeyService = async (input: CreateKeyInput, requester: JwtPayload) => {
  const owner_id = ownerOf(requester);
  const name = parseKeyName(input.name);
  const access = parseMcpAccess(input.modules);

  const key = `${KEY_START}${crypto.randomBytes(32).toString('base64url')}`;
  const connection = await createConnection({
    name,
    type: 'key',
    secret_hash: hashSecret(key),
    key_prefix: key.slice(0, KEY_PREFIX_LENGTH),
    access,
    user_id: requester.user_id,
    owner_id,
    created_by: requester.email,
    updated_by: requester.email,
  });
  return { ...toView(connection), key };
};

/** Izin baru langsung berlaku, tanpa menyambungkan ulang */
export const updateMcpAccessService = async (id: string, input: UpdateAccessInput, requester: JwtPayload): Promise<void> => {
  const owner_id = ownerOf(requester);
  assertUuid(id, 'id', 'ID sambungan');
  const access: ApiKeyAccess = { modules: parseModules(input.modules), branch_ids: null };
  if (!(await updateMcpAccess(id, owner_id, access, requester.email))) throw new NotFoundError('Sambungan tidak ditemukan');
};

export const deleteMcpConnectionService = async (id: string, requester: JwtPayload): Promise<void> => {
  const owner_id = ownerOf(requester);
  assertUuid(id, 'id', 'ID sambungan');
  if (!(await deleteConnection(id, owner_id, requester.email, MCP_TYPES))) throw new NotFoundError('Sambungan tidak ditemukan');
};

const findConnection = async (credential: string): Promise<McpConnection | null> => {
  if (credential.startsWith(KEY_START)) return findConnectionByKeyHash(hashSecret(credential), 'key');
  const claims = readMcpToken('access', credential);
  return claims && findLoginConnection(claims.connection_id);
};

/**
 * Pemilik key atau token dari aplikasi AI; null = tidak dikenal. Sambungannya dibaca setiap kali, jadi tombol
 * Putuskan langsung berlaku.
 */
export const authenticateMcpCaller = async (credential: string | undefined): Promise<McpCaller | null> => {
  const connection = credential ? await findConnection(credential) : null;
  if (!connection) return null;

  const user = await findUserById(connection.user_id);
  if (user?.role !== OWNER_ROLE) return null;

  await touchConnection(connection);
  return { connectionId: connection.id, name: connection.name, access: mcpAccessOf(connection), ownerId: connection.owner_id, email: user.email };
};
