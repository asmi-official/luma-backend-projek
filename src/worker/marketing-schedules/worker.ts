import logger from '../../config/logger';
import { planSchedules } from '../../services/marketing-schedules/planner';
import { claimDuePublication } from '../../services/marketing-publications/repository';
import { failInterruptedPublications, publishPublication } from '../../services/marketing-publications/publisher';
import type { WorkerDefinition } from '../index';

// perencana: tiap menit cek jadwal aktif, buat konten & tayang untuk jam tayang yang sudah dekat
const PLANNER_INTERVAL_MS = 60 * 1000;
// penerbit: tiap 30 detik posting tayang yang sudah jatuh tempo
const PUBLISHER_INTERVAL_MS = 30 * 1000;
// posting Instagram (proses container) paling lama ~2 menit: lebih dari ini dianggap terputus (server mati)
const STALE_PUBLISHING_MS = 10 * 60 * 1000;

let planning = false;
let publishing = false;

const plan = async (): Promise<void> => {
  if (planning) return;
  planning = true;
  try {
    await planSchedules();
  } finally {
    planning = false;
  }
};

const publish = async (): Promise<void> => {
  if (publishing) return;
  publishing = true;
  try {
    const stale = await failInterruptedPublications(new Date(Date.now() - STALE_PUBLISHING_MS));
    if (stale > 0) logger.warn(`[worker:marketing-publisher] ${stale} tayang terputus ditandai gagal`);

    for (let id = await claimDuePublication(); id; id = await claimDuePublication()) {
      await publishPublication(id);
    }
  } finally {
    publishing = false;
  }
};

export const marketingSchedulePlannerWorker: WorkerDefinition = {
  name: 'marketing-schedule-planner',
  intervalMs: PLANNER_INTERVAL_MS,
  run: plan,
};

export const marketingPublisherWorker: WorkerDefinition = {
  name: 'marketing-publisher',
  intervalMs: PUBLISHER_INTERVAL_MS,
  run: publish,
};
