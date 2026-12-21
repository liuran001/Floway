import { test } from 'vitest';

import { sweepExpiredRequestLogs } from '../src/request-logs.ts';
import {
  DEFAULT_REQUEST_LOG_SETTINGS,
  MILLISECONDS_PER_DAY,
  type RequestLogRecord,
} from '@floway-dev/gateway-contracts';
import { initRepo } from '@floway-dev/gateway-repo';
import { InMemoryRepo } from '@floway-dev/gateway-repo/testing';
import { assertEquals } from '@floway-dev/test-utils';

const makeRecord = (id: string, createdAt: number): RequestLogRecord => ({
  id,
  startedAt: createdAt - 100,
  createdAt,
  userId: 1,
  keyId: 'key_1',
  upstreamId: null,
  method: 'POST',
  path: '/v1/chat/completions',
  operation: 'chat',
  requestedModel: 'gpt-4o',
  model: 'gpt-4o',
  targetApi: null,
  isStream: false,
  status: 200,
  outcome: 'ok',
  durationMs: 100,
  ttftMs: null,
  tpotUs: null,
  inputTokens: 10,
  outputTokens: 5,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  cacheWrite1hTokens: 0,
  costNanodollars: null,
  costUsd: null,
  usageDetail: null,
  errorSummary: null,
  adminMeta: null,
  hasDump: false,
});

test('sweepExpiredRequestLogs keeps all rows when retentionDays is null and deletes older rows when configured', async () => {
  const repo = new InMemoryRepo();
  initRepo(repo);

  const now = 1_800_000_000_000;
  await repo.requestLogs.insert(makeRecord('01J20000000000000000000001', now - 10 * MILLISECONDS_PER_DAY));
  await repo.requestLogs.insert(makeRecord('01J20000000000000000000002', now - 2 * MILLISECONDS_PER_DAY));

  // Default retentionDays is null (keep forever).
  assertEquals(await sweepExpiredRequestLogs(now), 0);
  assertEquals((await repo.requestLogs.list({ filter: { allowedUserIds: null }, limit: 10 })).records.length, 2);

  // Configure 7-day retention -> only the 10-day-old row is deleted.
  await repo.siteSettings.save({
    siteName: null,
    announcement: null,
    requestLogs: { ...DEFAULT_REQUEST_LOG_SETTINGS, retentionDays: 7 },
  });
  assertEquals(await sweepExpiredRequestLogs(now), 1);
  const remaining = await repo.requestLogs.list({ filter: { allowedUserIds: null }, limit: 10 });
  assertEquals(remaining.records.map(r => r.id), ['01J20000000000000000000002']);
});
