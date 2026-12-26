import type { ApiAccessLevel, ApiModuleKey } from '../api-keys/modules';
import type { ApiKeyAccess } from '../api-keys/types';
import type { McpConnectionType } from './model';

export interface CreateKeyInput {
  name?: unknown;
  modules?: unknown;
}

export interface UpdateAccessInput {
  modules?: unknown;
}

/** Pemicu API tugas terjadwal Claude; url kosong = tidak dipanggil lagi */
export interface UpdateCallbackInput {
  url?: unknown;
  token?: unknown;
}

export interface DecideAuthorizationInput {
  request?: unknown;
  allow?: unknown;
  modules?: unknown;
}

export interface McpConnectionView {
  id: string;
  name: string;
  type: McpConnectionType;
  key_prefix: string | null;
  /** izin per data; semua data minimal bisa dibaca */
  modules: Partial<Record<ApiModuleKey, ApiAccessLevel>>;
  /** Luma memanggil AI ini sendiri; false = Owner menyuruhnya lewat chat */
  has_callback: boolean;
  callback_error: string | null;
  last_used_at: Date | null;
  created_at: Date;
}

export interface McpConnectionStatus {
  /** alamat yang ditempel di aplikasi AI; null = server belum lengkap pengaturannya */
  url: string | null;
  connections: McpConnectionView[];
  /** data yang izinnya bisa dipilih */
  modules: { key: ApiModuleKey; label: string; writable: boolean }[];
}

/** Pemilik sambungan yang sedang memanggil /mcp */
export interface McpCaller {
  connectionId: string;
  /** nama AI-nya di daftar sambungan */
  name: string;
  access: ApiKeyAccess;
  ownerId: string;
  email: string;
}

// ---------- isi token OAuth (lihat tokens.ts) ----------

export interface ClientClaims {
  client_name: string;
  redirect_uris: string[];
}

/** Permintaan izin yang sudah diperiksa, dibawa halaman Izinkan lalu dikirim balik ke backend */
export interface AuthorizationClaims {
  client_name: string;
  client_hash: string;
  redirect_uri: string;
  code_challenge: string;
  state?: string;
}

export interface CodeClaims {
  connection_id: string;
  client_hash: string;
  redirect_uri: string;
  code_challenge: string;
}

export interface RefreshClaims {
  connection_id: string;
  client_hash: string;
}

export interface AccessClaims {
  connection_id: string;
}
