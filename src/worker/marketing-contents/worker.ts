import logger from '../../config/logger';
import { claimNextQueuedContent, failStaleGeneratingContents } from '../../services/marketing-contents/repository';
import { processContent } from '../../services/marketing-contents/generator';
import type { WorkerDefinition } from '../index';

// antrean dicek tiap 5 detik. Satu konten bisa beberapa menit (analisis referensi + gambar + caption),
// jadi putaran berikutnya dilewati selama putaran sebelumnya masih mengerjakan antrean
const INTERVAL_MS = 5 * 1000;
// lebih lama dari proses terpanjang (video 60 detik = 8 klip Veo @ ±10 menit + sambung): konten "generating"
// selama ini dianggap terputus (server mati); adegan yang sudah jadi tetap tersimpan
const STALE_AFTER_MS = 150 * 60 * 1000;

let running = false;

const run = async (): Promise<void> => {
  if (running) return;
  running = true;
  try {
    const stale = await failStaleGeneratingContents(new Date(Date.now() - STALE_AFTER_MS));
    if (stale > 0) logger.warn(`[worker:marketing-content-generation] ${stale} konten terputus ditandai gagal`);

    // kerjakan antrean sampai habis, satu per satu (kuota AI dipakai bergantian)
    for (let id = await claimNextQueuedContent(); id; id = await claimNextQueuedContent()) {
      const startedAt = Date.now();
      await processContent(id);
      logger.info(`[worker:marketing-content-generation] konten ${id} selesai diproses dalam ${Math.round((Date.now() - startedAt) / 1000)} detik`);
    }
  } finally {
    running = false;
  }
};

export const marketingContentGenerationWorker: WorkerDefinition = {
  name: 'marketing-content-generation',
  intervalMs: INTERVAL_MS,
  run,
};

export default marketingContentGenerationWorker;
