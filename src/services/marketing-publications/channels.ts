/**
 * Akun mana yang diposting Luma sendiri. Cara tayang akun (publish_mode) menentukan alurnya:
 *   otomatis (api) + platform yang sudah didukung → konten langsung diposting, tanpa persetujuan
 *   manual, atau platform yang belum didukung     → konten harus disetujui dulu, lalu diunggah pemilik ("manual")
 */

// platform (value_param SOCIAL_PLATFORMS, huruf kecil) yang bisa diposting lewat API: lihat publisher.ts
export const AUTO_POST_PLATFORMS = ['facebook', 'instagram', 'tiktok'];

export type ChannelAccount = { publish_mode: string; platform?: { value_param: string } | null };

export const postsAutomatically = (account: ChannelAccount): boolean =>
  account.publish_mode === 'api' && AUTO_POST_PLATFORMS.includes(account.platform?.value_param.trim().toLowerCase() ?? '');

// alasan tayang akun manual dilewati saat jam tayang; menyetujui kontennya kemudian mengubahnya jadi "manual"
export const NOT_APPROVED_REASON = 'Konten belum disetujui sampai jam tayang';
