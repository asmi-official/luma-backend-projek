import { invalid } from './app-error';

// menerima 'HH:mm' maupun 'HH:mm:ss', selalu disimpan sebagai 'HH:mm:ss'. kosong berarti tanpa jam
export const normalizeTime = (value: string | null | undefined, field: string): string | null => {
  const time = value?.trim();
  if (!time) return null;
  if (!/^\d{2}:\d{2}(:\d{2})?$/.test(time)) throw invalid(field, 'Format jam harus HH:mm atau HH:mm:ss');
  return time.length === 5 ? `${time}:00` : time;
};
