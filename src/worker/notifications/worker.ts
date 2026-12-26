import { syncNotificationsService } from '../../services/notifications/service';
import type { WorkerDefinition } from '../index';

/** Promo yang berakhir besok, perubahan status laporan, dan penghapusan notifikasi lama */
export const notificationWorker: WorkerDefinition = {
  name: 'notifications',
  intervalMs: 5 * 60 * 1000,
  run: () => syncNotificationsService(),
};
