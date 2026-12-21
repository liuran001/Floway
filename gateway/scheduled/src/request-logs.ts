import { MILLISECONDS_PER_DAY } from '@floway-dev/gateway-contracts';
import { getRepo } from '@floway-dev/gateway-repo';

const REQUEST_LOG_DELETE_BATCH_SIZE = 500;
const MAX_BATCHES_PER_TICK = 4;

export const sweepExpiredRequestLogs = async (nowMs: number): Promise<number> => {
  const repo = getRepo();
  const settings = await repo.siteSettings.get();
  const retentionDays = settings.requestLogs.retentionDays;
  if (retentionDays === null) return 0;

  const cutoffMs = nowMs - retentionDays * MILLISECONDS_PER_DAY;
  let totalDeleted = 0;
  for (let batch = 0; batch < MAX_BATCHES_PER_TICK; batch += 1) {
    const deleted = await repo.requestLogs.deleteBeforeBatch(cutoffMs, REQUEST_LOG_DELETE_BATCH_SIZE);
    totalDeleted += deleted;
    if (deleted < REQUEST_LOG_DELETE_BATCH_SIZE) break;
  }
  return totalDeleted;
};
