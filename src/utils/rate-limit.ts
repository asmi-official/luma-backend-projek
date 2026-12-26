const WINDOW_MS = 60_000;
// kunci dari luar (mis. nomor HP) bisa apa saja, jadi yang sudah lewat dibuang sebelum menumpuk
const MAX_WINDOWS = 10_000;

// cukup di memori: backend jalan satu proses per environment, dan hitungannya hanya berumur semenit
const windows = new Map<string, { startedAt: number; count: number }>();

const dropExpired = (now: number): void => {
  for (const [key, { startedAt }] of windows) if (now - startedAt >= WINDOW_MS) windows.delete(key);
};

/** Mencatat satu permintaan. Hasilnya detik yang harus ditunggu, atau 0 kalau masih di bawah `perMinute` */
export const hitRateLimit = (key: string, perMinute: number, now = Date.now()): number => {
  const current = windows.get(key);
  if (!current || now - current.startedAt >= WINDOW_MS) {
    if (windows.size >= MAX_WINDOWS) dropExpired(now);
    windows.set(key, { startedAt: now, count: 1 });
    return 0;
  }
  current.count += 1;
  return current.count > perMinute ? Math.ceil((current.startedAt + WINDOW_MS - now) / 1000) : 0;
};
