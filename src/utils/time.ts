import { invalid } from './app-error';

// menerima 'HH:mm' maupun 'HH:mm:ss', selalu disimpan sebagai 'HH:mm:ss'. kosong berarti tanpa jam
export const normalizeTime = (value: string | null | undefined, field: string): string | null => {
  const time = value?.trim();
  if (!time) return null;
  if (!/^\d{2}:\d{2}(:\d{2})?$/.test(time)) throw invalid(field, 'Format jam harus HH:mm atau HH:mm:ss');
  return time.length === 5 ? `${time}:00` : time;
};

// Tanggal dan jam usaha selalu WIB, tidak mengikuti UTC atau zona waktu server.
// Dengan toISOString() saja, pukul 00.00-07.00 WIB masih terbaca sebagai hari sebelumnya
const wibIso = (at: Date): string => new Date(at.getTime() + 7 * 60 * 60 * 1000).toISOString();

/** tanggal WIB (YYYY-MM-DD) dari sebuah waktu */
export const wibDate = (at: Date): string => wibIso(at).slice(0, 10);

/** awal hari (00.00 WIB) dari sebuah tanggal YYYY-MM-DD */
export const wibDayStart = (date: string): Date => new Date(`${date}T00:00:00+07:00`);

/** jam WIB (HH:mm:ss) dari sebuah waktu */
export const wibTime = (at: Date): string => wibIso(at).slice(11, 19);
