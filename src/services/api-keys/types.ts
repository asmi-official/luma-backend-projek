import type { ApiAccessLevel, ApiModuleKey } from './modules';

/** Isi kolom access sebuah key */
export interface ApiKeyAccess {
  modules: Partial<Record<ApiModuleKey, ApiAccessLevel>>;
  /** null = semua cabang, termasuk yang dibuat nanti */
  branch_ids: string[] | null;
}

export interface CreateApiKeyInput {
  name?: unknown;
  modules?: unknown;
  branch_ids?: unknown;
  expires_in_days?: unknown;
}

export interface ApiKeyView {
  id: string;
  name: string;
  key_prefix: string | null;
  access: ApiKeyAccess;
  last_used_at: Date | null;
  expires_at: Date | null;
  created_at: Date;
}
