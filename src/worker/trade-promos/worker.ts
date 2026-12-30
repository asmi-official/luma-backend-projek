import { sendClaimRemindersService } from '../../services/debit-notes/reminders';
import type { WorkerDefinition } from '../index';

let isRunning = false;

// WhatsApp bisa lambat, jadi putaran baru dilewati selama yang sebelumnya belum selesai
const run = async (): Promise<void> => {
  if (isRunning) return;
  isRunning = true;
  try {
    await sendClaimRemindersService();
  } finally {
    isRunning = false;
  }
};

/** Batas klaim promo, laporan mingguan supplier, dan klaim yang belum diganti atau dicek, mulai pukul 09.00 WIB */
export const tradePromoWorker: WorkerDefinition = {
  name: 'trade-promo',
  intervalMs: 15 * 60 * 1000,
  run,
};
