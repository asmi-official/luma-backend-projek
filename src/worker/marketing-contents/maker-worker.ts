import logger from '../../config/logger';
import { callContentMaker } from '../../services/mcp-connections/callback';
import { setCallbackError } from '../../services/mcp-connections/repository';
import { findMakersToCall, markMakerCalled, releaseFromMaker, releaseOverdueFromMakers, releaseOverdueManual } from '../../services/marketing-contents/repository';
import type { WorkerDefinition } from '../index';

/** Konten yang dibuat di luar AI Luma: AI milik Owner dipanggil, dan AI Luma mengambil alih bila tidak ada hasilnya */

const INTERVAL_MS = 10 * 1000;
// perencana membuat konten seminggu satu per satu; ditunggu sampai tidak ada yang menyusul
const QUIET_SECONDS = 20;
const NO_ANSWER = 'AI ini tidak mengirim hasil sampai batas waktunya, jadi kontennya dibuat AI Luma.';

const requestText = (count: number): string =>
  `Luma meminta ${count} konten media sosial dibuat. Lewat konektor Luma: panggil luma_content_requests, buat semuanya, lalu kirim satu per satu dengan luma_submit_content.`;

const callMaker = async (connectionId: string): Promise<void> => {
  const ids = await markMakerCalled(connectionId);
  if (ids.length === 0) return;
  const error = await callContentMaker(connectionId, requestText(ids.length));
  await setCallbackError(connectionId, error);
  if (!error) return;
  logger.warn(`[worker:marketing-content-maker] sambungan ${connectionId} gagal dipanggil: ${error}`);
  await releaseFromMaker(ids);
};

const run = async (): Promise<void> => {
  await releaseOverdueManual();
  for (const id of await releaseOverdueFromMakers()) await setCallbackError(id, NO_ANSWER);
  for (const id of await findMakersToCall(QUIET_SECONDS)) await callMaker(id);
};

export const marketingContentMakerWorker: WorkerDefinition = { name: 'marketing-content-maker', intervalMs: INTERVAL_MS, run };
