/**
 * Alamat publik HTTPS backend Luma tanpa garis miring di belakang, untuk pihak luar yang perlu memanggil Luma.
 * PUBLIC_BASE_URL, lalu OAUTH_REDIRECT_BASE_URL (tunnel), lalu BASE_URL. null kalau kosong atau alamat lokal.
 */
export const getPublicBaseUrl = (): string | null => {
  const base = [process.env.PUBLIC_BASE_URL, process.env.OAUTH_REDIRECT_BASE_URL, process.env.BASE_URL]
    .map((value) => value?.trim().replace(/\/+$/, ''))
    .find(Boolean);
  if (!base || !URL.canParse(base)) return null;
  const { protocol, hostname } = new URL(base);
  return protocol === 'https:' && !['localhost', '127.0.0.1'].includes(hostname) ? base : null;
};
