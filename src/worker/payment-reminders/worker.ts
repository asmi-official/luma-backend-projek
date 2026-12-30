import { sendPaymentRemindersService } from '../../services/payment-terms/reminders';
import type { WorkerDefinition } from '../index';

let isRunning = false;

// WhatsApp bisa lambat, jadi putaran baru dilewati selama yang sebelumnya belum selesai
const run = async (): Promise<void> => {
  if (isRunning) return;
  isRunning = true;
  try {
    await sendPaymentRemindersService();
  } finally {
    isRunning = false;
  }
};

/** Pengingat jatuh tempo piutang dan hutang, mulai pukul 09.00 WIB */
export const paymentReminderWorker: WorkerDefinition = {
  name: 'payment-reminder',
  intervalMs: 15 * 60 * 1000,
  run,
};
