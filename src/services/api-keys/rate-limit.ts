const WINDOW_MS = 60_000;
export const REQUESTS_PER_MINUTE = 120;

// cukup di memori: backend jalan satu proses per environment, dan hitungannya hanya berumur semenit
const windows = new Map<string, { startedAt: number; count: number }>();

/** Mencatat satu permintaan. Hasilnya detik yang harus ditunggu, atau 0 kalau masih di bawah batas */
export const hitRateLimit = (key_id: string, now = Date.now()): number => {
  const current = windows.get(key_id);
  if (!current || now - current.startedAt >= WINDOW_MS) {
    windows.set(key_id, { startedAt: now, count: 1 });
    return 0;
  }
  current.count += 1;
  return current.count > REQUESTS_PER_MINUTE ? Math.ceil((current.startedAt + WINDOW_MS - now) / 1000) : 0;
};
