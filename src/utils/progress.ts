const SAVE_INTERVAL_MS = 500;
// 100 baru benar setelah semuanya tersimpan
const MAX_PERCENT = 99;

/** Persen pekerjaan yang sudah selesai; disimpan paling sering dua kali per detik supaya tidak memperlambat pekerjaannya */
export const trackProgress = (total: number, save: (percent: number) => void) => {
  let done = 0;
  let savedAt = 0;
  return (count: number): void => {
    done += count;
    if (Date.now() - savedAt < SAVE_INTERVAL_MS) return;
    savedAt = Date.now();
    save(Math.min(MAX_PERCENT, Math.floor((done / Math.max(total, 1)) * 100)));
  };
};
