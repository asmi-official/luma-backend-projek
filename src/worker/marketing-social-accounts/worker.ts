import logger from '../../config/logger';
import sequelize from '../../databases';
import { refreshLeadTimeMs } from '../../clients/social-media';
import { findSocialAccountsExpiringBefore } from '../../services/marketing-social-accounts/repository';
import { refreshSocialAccountTokenService } from '../../services/marketing-social-accounts/service';
import type { WorkerDefinition } from '../index';

// jalan tiap 15 menit. Token diperpanjang sebelum habis: TikTok 2 jam sebelumnya (berlaku 24 jam),
// Instagram & Facebook 7 hari sebelumnya (berlaku ~60 hari)
const INTERVAL_MS = 15 * 60 * 1000;
const MAX_LEAD_MS = 7 * 24 * 60 * 60 * 1000;

const run = async (): Promise<void> => {
  const now = Date.now();
  const candidates = await findSocialAccountsExpiringBefore(new Date(now + MAX_LEAD_MS));

  const due = candidates.filter((account) => {
    const platformName = (account.get('platform') as { value_param?: string } | null)?.value_param ?? '';
    return account.token_expires_at!.getTime() - now <= refreshLeadTimeMs(platformName);
  });
  if (due.length === 0) return;

  let refreshed = 0;
  for (const account of due) {
    // satu transaksi per akun: kegagalan satu akun tidak membatalkan akun lain
    const t = await sequelize.transaction();
    try {
      if (await refreshSocialAccountTokenService(account.id, t)) refreshed += 1;
      await t.commit();
    } catch (err) {
      await t.rollback();
      logger.error(`[worker:social-token-refresh] akun ${account.id}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  logger.info(`[worker:social-token-refresh] ${refreshed} dari ${due.length} token akun sosial media diperpanjang`);
};

export const socialTokenRefreshWorker: WorkerDefinition = {
  name: 'social-token-refresh',
  intervalMs: INTERVAL_MS,
  run,
};

export default socialTokenRefreshWorker;
