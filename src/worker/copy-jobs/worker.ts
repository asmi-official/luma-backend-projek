import { failInterruptedCopies } from '../../services/copy-jobs/service';
import type { WorkerDefinition } from '../index';

/** Salinan yang terputus ditandai gagal, supaya usahanya bisa menyalin lagi */
export const copyJobWorker: WorkerDefinition = {
  name: 'copy-jobs',
  intervalMs: 5 * 60 * 1000,
  run: () => failInterruptedCopies(),
};
