import type { MiddlewareAIAccount, MiddlewareAIProvider } from '../../clients/middleware-ai';

export type Requester = { user_id: string; role: string; email: string };

/** Kolom jatah coba di ai_connector_credentials, satu untuk tiap fitur (lihat trial.ts) */
export type TrialColumn = 'trial_chats' | 'trial_insights';

// provider_id untuk menghubungkan akun baru, atau account_id untuk login ulang akun yang ada
export interface StartAILoginInput {
  provider_id?: string;
  account_id?: string;
}

// secret key (msk_...) dari halaman Profil web middleware milik bisnis ini
export interface SaveMiddlewareKeyInput {
  api_key: string;
}

// API key layanan AI (mis. ChatGPT dari platform.openai.com), untuk layanan yang tidak memakai login browser
export interface SaveAIKeyInput {
  provider_id?: string;
  api_key?: string;
}

export interface UpdateAIAccountInput {
  enabled?: boolean;
}

// satu layanan AI (mis. Google Gemini) beserta akun yang sudah terhubung
export interface AIConnection {
  provider: MiddlewareAIProvider;
  accounts: MiddlewareAIAccount[];
}

// akun middleware bisnis ini (lewat secret key yang tersimpan di database)
export interface MiddlewareConnection {
  // own = akun web middleware milik Owner (ditempel di AI Connect), automatic = dibuat Luma
  source: 'own' | 'automatic';
  key_prefix: string;
  connected: boolean;
  // diisi bila key sudah tidak diterima middleware (mis. dihapus di halaman Profil)
  last_error: string | null;
  connected_by: string;
  last_checked_at: Date | null;
}

export interface AIConnectorStatus {
  // MIDDLEWARE_BASE_URL sudah diisi di .env
  configured: boolean;
  middleware: MiddlewareConnection | null;
  // email Owner sudah punya akun web middleware (akun otomatis tidak bisa dibuat): pakai secret key akun itu
  existing_account_email: string | null;
  // browser login di server middleware sedang menyala
  login_available: boolean;
  connections: AIConnection[];
}
