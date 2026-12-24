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
  touchConnection,
} from '../mcp-connections/repository';
import { parseKeyName } from '../mcp-connections/service';
import { hashSecret } from '../mcp-connections/tokens';
import { ensureSandboxService, resetSandboxService, sandboxOwnerId } from '../sandbox/service';
import { OWNER_ROLE } from '../users/model';
import { findUserById } from '../users/repository';
import { API_MODULE_KEYS, API_MODULES, findApiModule, type ApiModuleKey } from './modules';
import { hitRateLimit, REQUESTS_PER_MINUTE } from './rate-limit';
import type { ApiKeyAccess, ApiKeyView, CreateApiKeyInput } from './types';

const KEY_START = 'luma_api_';
const TEST_KEY_START = 'luma_test_';
const KEY_PREFIX_LENGTH = 16;
const MAX_EXPIRY_DAYS = 3650;
const DAY_MS = 24 * 60 * 60 * 1000;
const READ_METHODS = ['GET', 'HEAD'];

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
  modules: API_MODULE_KEYS.map((key) => ({ key, label: API_MODULES[key].label, writable: API_MODULES[key].writable })),
  requests_per_minute: REQUESTS_PER_MINUTE,
});

const parseModules = (value: unknown): ApiKeyAccess['modules'] => {
  const entries = value && typeof value === 'object' && !Array.isArray(value) ? Object.entries(value) : [];
  if (entries.length === 0) throw invalid('modules', 'Pilih minimal satu data yang boleh dibuka');
  for (const [key, level] of entries) {
    if (!API_MODULE_KEYS.includes(key as ApiModuleKey)) throw invalid('modules', `Data "${key}" tidak dikenal`);
    const { label, writable } = API_MODULES[key as ApiModuleKey];
    if (level !== 'read' && level !== 'write') throw invalid('modules', `Izin ${label} harus read atau write`);
    if (level === 'write' && !writable) throw invalid('modules', `${label} hanya bisa dibaca lewat API`);
  }
  return Object.fromEntries(entries);
};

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

const assertModuleAccess = ({ modules }: ApiKeyAccess, baseUrl: string, method: string): void => {
  const module = findApiModule(baseUrl);
  if (!module) throw new ForbiddenError('Alamat ini tidak dibuka untuk API integrasi');
  const { label } = API_MODULES[module];
  if (!modules[module]) throw new ForbiddenError(`Key ini tidak punya izin membuka ${label}`);
  if (modules[module] !== 'write' && !READ_METHODS.includes(method)) {
    throw new ForbiddenError(`Key ini hanya boleh membaca ${label}`);
  }
};

/**
 * Pemilik key sebagai peminta biasa, dengan akses sebatas izin key-nya. Key dibaca setiap kali, jadi key yang
 * dicabut langsung mati.
 */
export const authenticateApiKey = async (key: string, baseUrl: string, method: string): Promise<JwtPayload> => {
  const isKey = [KEY_START, TEST_KEY_START].some((start) => key.startsWith(start));
  const connection = isKey ? await findConnectionByKeyHash(hashSecret(key), 'api') : null;
  const owner = connection && (await findUserById(connection.user_id));
  if (!connection?.access || owner?.role !== OWNER_ROLE) {
    throw new UnauthorizedError('x-api-key tidak berlaku', [
      { field: 'x-api-key', message: 'Key salah, sudah kedaluwarsa, atau sudah dicabut' },
    ]);
  }

  const wait = hitRateLimit(connection.id);
  if (wait > 0) throw new TooManyRequestsError(`Maksimal ${REQUESTS_PER_MINUTE} permintaan per menit. Coba lagi dalam ${wait} detik.`, wait);

  assertModuleAccess(connection.access, baseUrl, method);
  await touchConnection(connection);

  const granted = Object.keys(connection.access.modules) as ApiModuleKey[];
  return {
    user_id: connection.access.test ? sandboxOwnerId(connection.owner_id) : connection.owner_id,
    // tercatat di created_by dan updated_by, supaya perubahan lewat API bisa dibedakan dari perubahan Owner
    email: `API: ${connection.name}`,
    username: connection.name,
    role: API_ROLE,
    api_access: { menus: granted.flatMap((module) => API_MODULES[module].menus), branch_ids: connection.access.branch_ids },
  };
};
