import { syncPendingPaymentsService } from '../../services/transactions/service';
import type { WorkerDefinition } from '../index';

let isRunning = false;

// Midtrans bisa lambat, jadi putaran baru dilewati selama yang sebelumnya belum selesai
const run = async (): Promise<void> => {
  if (isRunning) return;
  isRunning = true;
  try {
    await syncPendingPaymentsService();
  } finally {
    isRunning = false;
  }
};

/** Menyelesaikan transaksi QRIS dan VA yang dibayar atau kedaluwarsa setelah layar Kasir ditutup */
export const pendingPaymentWorker: WorkerDefinition = {
  name: 'pending-payment',
  intervalMs: 60 * 1000,
  run,
};
