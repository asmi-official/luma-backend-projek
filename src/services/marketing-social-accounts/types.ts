import type { PublishMode } from './model';

// api    → access_token wajib, koneksi dites ke platform sebelum disimpan
// manual → tanpa token, account_name wajib (konten disiapkan lalu diunggah sendiri)
export interface CreateSocialAccountInput {
  company_id?: string; // cabang pemilik, default Pusat; tidak bisa diubah
  platform_id: string;
  publish_mode?: PublishMode;
  access_token?: string;
  refresh_token?: string;
  // opsional: masa berlaku token bila diketahui dari halaman developer platform (ISO 8601)
  token_expires_at?: string;
  account_name?: string;
  username?: string;
  is_active?: boolean;
}

// semua opsional. Token yang dikirim kosong/undefined berarti "jangan ubah", bukan "kosongkan"
export interface UpdateSocialAccountInput {
  company_id?: string; // tidak bisa diubah
  publish_mode?: PublishMode;
  access_token?: string;
  refresh_token?: string;
  token_expires_at?: string;
  account_name?: string;
  username?: string;
  is_active?: boolean;
}

export type Requester = { user_id: string; role: string; email: string };
