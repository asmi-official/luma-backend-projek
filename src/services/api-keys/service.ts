import crypto from 'crypto';
import type { JwtPayload } from '../../utils/jwt';
import { ForbiddenError, invalid, NotFoundError, TooManyRequestsError, UnauthorizedError } from '../../utils/app-error';
import { assertUuid } from '../../utils/quantity';
import { countOwnedCompanies } from '../company/repository';
import type McpConnection from '../mcp-connections/model';
import {
  createConnection,
  deleteConnection,
  findApiKeysByOwner,
  findConnectionByKeyHash,
  findMcpConnectionById,
  touchConnection,
} from '../mcp-connections/repository';
import { parseKeyName } from '../mcp-connections/service';
import { hashSecret, readMcpToken } from '../mcp-connections/tokens';
import { ensureSandboxService, resetSandboxService, sandboxOwnerId } from '../sandbox/service';
import { OWNER_ROLE } from '../users/model';
import { findUserById } from '../users/repository';
import { assertModuleAccess, mcpAccessOf, moduleOptions, parseModules, type ApiRequest } from './access';
import { API_MODULES, type ApiModuleKey } from './modules';
import { hitRateLimit } from '../../utils/rate-limit';
import type { ApiKeyAccess, ApiKeyView, CreateApiKeyInput } from './types';

const KEY_START = 'luma_api_';
const TEST_KEY_START = 'luma_test_';
const KEY_PREFIX_LENGTH = 16;
const REQUESTS_PER_MINUTE = 120;
const MAX_EXPIRY_DAYS = 3650;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Bukan nama role yang dipakai karyawan: key tidak pernah dianggap Owner, jadi service khusus Owner menolaknya */
const API_ROLE = 'API';

const ownerOf = (requester: JwtPayload): string => {
  if (requester.role !== OWNER_ROLE) throw new ForbiddenError('Hanya Owner yang dapat mengatur API integrasi');
  return requester.user_id;
};

const toView = ({ id, name, key_prefix, access, last_used_at, expires_at, created_at }: McpConnection): ApiKeyView => ({
  id, name, key_prefix, access: access!, last_used_at, expires_at, created_at,
});

export const getApiKeysService = async (requester: JwtPayload) => ({
  keys: (await findApiKeysByOwner(ownerOf(requester))).map(toView),
  modules: moduleOptions(),
  requests_per_minute: REQUESTS_PER_MINUTE,
});

const parseBranchIds = async (value: unknown, owner_id: string): Promise<string[] | null> => {
  if (value === undefined || value === null) return null;
  if (!Array.isArray(value) || value.length === 0) throw invalid('branch_ids', 'Pilih minimal satu cabang');
  const ids = [...new Set(value.map((id) => assertUuid(id, 'branch_ids', 'Cabang')))];
  if ((await countOwnedCompanies(ids, owner_id)) !== ids.length) throw invalid('branch_ids', 'Cabang tidak ditemukan');
  return ids;
};

const parseTest = (value: unknown, branch_ids: unknown): boolean => {
  if (value === undefined || value === null) return false;
  if (typeof value !== 'boolean') throw invalid('test', 'test harus true atau false');
  if (value && Array.isArray(branch_ids)) throw invalid('branch_ids', 'Key uji coba selalu membuka semua cabang contoh');
  return value;
};

const parseExpiry = (days: unknown): Date | null => {
  if (days === undefined || days === null) return null;
  if (!Number.isInteger(days) || (days as number) < 1 || (days as number) > MAX_EXPIRY_DAYS) {
    throw invalid('expires_in_days', `Masa berlaku harus 1 sampai ${MAX_EXPIRY_DAYS} hari`);
  }
  return new Date(Date.now() + (days as number) * DAY_MS);
};

/** Key hanya ada di balasan ini; yang disimpan cuma hash-nya */
export const createApiKeyService = async (input: CreateApiKeyInput, requester: JwtPayload) => {
  const owner_id = ownerOf(requester);
  const name = parseKeyName(input.name);
  const modules = parseModules(input.modules);
  const expires_at = parseExpiry(input.expires_in_days);
  const test = parseTest(input.test, input.branch_ids);
  const branch_ids = await parseBranchIds(input.branch_ids, owner_id);
  if (test) await ensureSandboxService(owner_id);

  const key = `${test ? TEST_KEY_START : KEY_START}${crypto.randomBytes(32).toString('base64url')}`;
  const connection = await createConnection({
    name,
    type: 'api',
    secret_hash: hashSecret(key),
    key_prefix: key.slice(0, KEY_PREFIX_LENGTH),
    access: { modules, branch_ids, ...(test && { test }) },
    expires_at,
    user_id: requester.user_id,
    owner_id,
    created_by: requester.email,
    updated_by: requester.email,
  });
  return { ...toView(connection), key };
};

export const deleteApiKeyService = async (id: string, requester: JwtPayload): Promise<void> => {
  const owner_id = ownerOf(requester);
  assertUuid(id, 'id', 'ID key');
  if (!(await deleteConnection(id, owner_id, requester.email, ['api']))) throw new NotFoundError('Key tidak ditemukan');
};

export const resetApiSandboxService = (requester: JwtPayload): Promise<void> => resetSandboxService(ownerOf(requester));

/** x-api-key aplikasi luar, atau tiket sekali jalan untuk AI yang memanggil API lewat Luma MCP */
const findApiConnection = async (key: string): Promise<{ connection: McpConnection; access: ApiKeyAccess; actor: string } | null> => {
  const ticket = readMcpToken('api', key);
  if (ticket) {
    const connection = await findMcpConnectionById(ticket.connection_id);
    return connection && { connection, access: mcpAccessOf(connection), actor: 'AI' };
  }
  if (![KEY_START, TEST_KEY_START].some((start) => key.startsWith(start))) return null;
  const connection = await findConnectionByKeyHash(hashSecret(key), 'api');
  return connection?.access ? { connection, access: connection.access, actor: 'API' } : null;
};

/**
 * Pemilik key sebagai peminta biasa, dengan akses sebatas izin key-nya. Key dibaca setiap kali, jadi key yang
 * dicabut langsung mati.
 */
export const authenticateApiKey = async (key: string, request: ApiRequest): Promise<JwtPayload> => {
  const found = await findApiConnection(key);
  const owner = found && (await findUserById(found.connection.user_id));
  if (!found || owner?.role !== OWNER_ROLE) {
    throw new UnauthorizedError('x-api-key tidak berlaku', [
      { field: 'x-api-key', message: 'Key salah, sudah kedaluwarsa, atau sudah dicabut' },
    ]);
  }

  const { connection, access, actor } = found;
  const wait = hitRateLimit(connection.id, REQUESTS_PER_MINUTE);
  if (wait > 0) throw new TooManyRequestsError(`Maksimal ${REQUESTS_PER_MINUTE} permintaan per menit. Coba lagi dalam ${wait} detik.`, wait);

  assertModuleAccess(access, request);
  await touchConnection(connection);

  const granted = Object.keys(access.modules) as ApiModuleKey[];
  return {
    user_id: access.test ? sandboxOwnerId(connection.owner_id) : connection.owner_id,
    // tercatat di created_by dan updated_by, supaya perubahan lewat API atau AI bisa dibedakan dari perubahan Owner
    email: `${actor}: ${connection.name}`,
    username: connection.name,
    role: API_ROLE,
    api_access: { menus: granted.flatMap((module) => API_MODULES[module].menus), branch_ids: access.branch_ids },
  };
};
