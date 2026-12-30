import { confirmExpiredPaymentsService, remindUnansweredPaymentsService } from '../../services/purchase-payments/auto-confirm';
import type { WorkerDefinition } from '../index';

let isRunning = false;

// WhatsApp bisa lambat, jadi putaran baru dilewati selama yang sebelumnya belum selesai
const run = async (): Promise<void> => {
  if (isRunning) return;
  isRunning = true;
  try {
    await confirmExpiredPaymentsService();
    await remindUnansweredPaymentsService();
  } finally {
    isRunning = false;
  }
};

/** Mengingatkan supplier yang belum mengecek uang PO, lalu menutupnya sebagai diterima sesudah batasnya lewat */
export const purchasePaymentWorker: WorkerDefinition = {
  name: 'purchase-payment',
  intervalMs: 15 * 60 * 1000,
  run,
};
