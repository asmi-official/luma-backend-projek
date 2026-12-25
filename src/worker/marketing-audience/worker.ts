import logger from '../../config/logger';
import { findStaleAccountIds } from '../../services/marketing-audience/repository';
import { INSIGHT_PLATFORMS, syncAccountAudience } from '../../services/marketing-audience/sync';
import type { WorkerDefinition } from '../index';

// angka platform bergeser pelan (terlambat sampai 48 jam), tetapi Story hilang setelah 24 jam: tiap akun dibaca tiap 6 jam
const INTERVAL_MS = 30 * 60 * 1000;
const STALE_MS = 6 * 60 * 60 * 1000;

let running = false;

const run = async (): Promise<void> => {
  if (running) return;
  running = true;
  try {
    const ids = await findStaleAccountIds(INSIGHT_PLATFORMS, new Date(Date.now() - STALE_MS));
    for (const id of ids) {
      try {
        await syncAccountAudience(id);
      } catch (err) {
        logger.warn(`[worker:marketing-audience] akun ${id}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  } finally {
    running = false;
  }
};

export const marketingAudienceWorker: WorkerDefinition = { name: 'marketing-audience', intervalMs: INTERVAL_MS, run };
