import { ForbiddenError, invalid } from '../../utils/app-error';
import type McpConnection from '../mcp-connections/model';
import { API_MODULE_KEYS, API_MODULES, findApiModule, type ApiAccessLevel, type ApiModuleKey } from './modules';
import type { ApiKeyAccess } from './types';

/** Izin per data, dipakai bersama oleh API integrasi dan Luma MCP */

export interface ApiRequest {
  method: string;
  /** Alamat router, mis. "/api/products" */
  baseUrl: string;
}

const READ_METHODS = ['GET', 'HEAD'];

export const moduleOptions = () =>
  API_MODULE_KEYS.map((key) => ({ key, label: API_MODULES[key].label, writable: API_MODULES[key].writable }));

export const parseModules = (value: unknown): ApiKeyAccess['modules'] => {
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

const READ_ALL = Object.fromEntries(API_MODULE_KEYS.map((key) => [key, 'read'])) as Record<ApiModuleKey, ApiAccessLevel>;

/**
 * Izin AI yang tersambung lewat Luma MCP. Membaca selalu terbuka untuk semua data dan cabang, sama dengan yang
 * dibuka luma-mcp; yang dipilih Owner hanya data yang boleh diubah.
 */
export const mcpAccessOf = ({ access }: McpConnection): ApiKeyAccess => ({
  modules: { ...READ_ALL, ...access?.modules },
  branch_ids: null,
});

export const assertModuleAccess = ({ modules }: ApiKeyAccess, { baseUrl, method }: ApiRequest): void => {
  const module = findApiModule(baseUrl);
  if (!module) throw new ForbiddenError('Alamat ini tidak dibuka untuk API integrasi');
  const { label } = API_MODULES[module];
  if (!modules[module]) throw new ForbiddenError(`Key ini tidak punya izin membuka ${label}`);
  if (modules[module] !== 'write' && !READ_METHODS.includes(method)) {
    throw new ForbiddenError(`Key ini hanya boleh membaca ${label}`);
  }
};
