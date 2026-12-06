import { facebookOAuth, facebookPage, instagram, instagramOAuth } from './meta';
import { tiktok, tiktokOAuth } from './tiktok';

/**
 * Kontrak bersama client sosial media pemasaran (Instagram, Facebook, TikTok, dan platform berikutnya).
 * Satu implementasi per platform: tes koneksi (sekaligus membaca profil akun) dan memperpanjang token.
 */

export interface SocialTokens {
  access_token: string;
  refresh_token: string | null;
  expires_at: Date | null;
  scopes: string | null;
  // akun di platform yang dipakai token ini, bila token-nya tidak menunjuk satu akun saja
  // (Instagram lewat Login Terpadu Meta: id akun Instagram Bisnis)
  account_id?: string | null;
}

export interface SocialProfile {
  external_id: string;
  account_name: string;
  username: string | null;
  avatar_url: string | null;
}

export interface SocialConnection {
  /** tes token ke platform; gagal = throw (BadRequestError bila token ditolak) */
  verify(tokens: SocialTokens): Promise<{ profile: SocialProfile; tokens: SocialTokens }>;
  /** apakah token platform ini bisa diperpanjang otomatis dengan konfigurasi sekarang */
  canRefresh(): boolean;
  /** tukar token yang hampir habis dengan token baru */
  refresh(tokens: SocialTokens): Promise<SocialTokens>;
}

/**
 * Login resmi (OAuth) satu platform: pengguna login & klik "Izinkan" di halaman platform itu sendiri
 * (tab/popup di browser pengguna), lalu platform mengembalikan `code` ke callback Luma.
 * Password tidak pernah lewat Luma, dan pengguna tidak pernah melihat token.
 */
export interface SocialOAuth {
  /** App ID & secret platform sudah diisi di .env */
  isConfigured(): boolean;
  authorizeUrl(state: string, redirectUri: string): string;
  /**
   * tukar code dari callback dengan token jangka panjang. Satu token per akun yang diizinkan:
   * Instagram & TikTok satu akun, Facebook satu per Halaman yang dicentang pengguna di dialog Facebook
   */
  exchangeCode(code: string, redirectUri: string): Promise<SocialTokens[]>;
}

/**
 * Platform di flex_params (type_param = SOCIAL_PLATFORMS) dikenali dari value_param-nya.
 * Platform yang belum ada di sini (mis. LinkedIn, YouTube) tetap bisa dipakai dengan mode manual.
 */
const CONNECTIONS: Record<string, SocialConnection> = {
  instagram,
  facebook: facebookPage,
  tiktok,
};

export const getSocialConnection = (platformName: string): SocialConnection | null =>
  CONNECTIONS[platformName.trim().toLowerCase()] ?? null;

// platform yang sudah punya tombol "Hubungkan" (OAuth). Yang belum: hanya lewat token / mode manual
const OAUTHS: Record<string, SocialOAuth> = {
  instagram: instagramOAuth,
  facebook: facebookOAuth,
  tiktok: tiktokOAuth,
};

export const getSocialOAuth = (platformName: string): SocialOAuth | null =>
  OAUTHS[platformName.trim().toLowerCase()] ?? null;

/** sebelum token habis, berapa lama lebih dulu worker memperpanjangnya (TikTok hanya berlaku 24 jam) */
export const refreshLeadTimeMs = (platformName: string): number =>
  platformName.trim().toLowerCase() === 'tiktok' ? 2 * 60 * 60 * 1000 : 7 * 24 * 60 * 60 * 1000;
