import { test } from 'vitest';

import { SqlRepo } from '../src/sql.ts';
import type { Repo } from '../src/types.ts';
import { InMemoryRepo } from './memory.ts';
import { createSqliteTestDb } from './test-sqlite.ts';
import {
  computeUsageDetailCost,
  decimalUsdToNanodollars,
  DEFAULT_REQUEST_LOG_SETTINGS,
  nanodollarsToDecimalUsd,
  type RequestLogRecord,
} from '@floway-dev/gateway-contracts';
import { assertEquals } from '@floway-dev/test-utils';

const makeRecord = (overrides: Partial<RequestLogRecord> = {}): RequestLogRecord => ({
  id: '01J00000000000000000000001',
  startedAt: 1_700_000_000_000,
  createdAt: 1_700_000_001_200,
  userId: 1,
  keyId: 'key_1',
  upstreamId: null,
  method: 'POST',
  path: '/v1/chat/completions',
  operation: 'chat',
  requestedModel: 'gpt-4o-mini',
  model: 'gpt-4o-mini',
  targetApi: null,
  isStream: true,
  status: 200,
  outcome: 'ok',
  durationMs: 1200,
  ttftMs: 250,
  tpotUs: 15000,
  inputTokens: 100,
  outputTokens: 50,
  cacheReadTokens: 20,
  cacheWriteTokens: 10,
  cacheWrite1hTokens: 5,
  costNanodollars: 125_000,
  costUsd: '0.000125',
  usageDetail: {
    metrics: [
      { metric: 'input_tokens', quantity: '100', unitPrice: '0.000001', cost: '0.0001' },
      { metric: 'output_tokens', quantity: '50', unitPrice: '0.0000005', cost: '0.000025' },
    ],
  },
  errorSummary: null,
  adminMeta: {
    clientIp: '203.0.113.10',
    runtimeLocation: 'LOCAL',
    upstreamRequestId: 'req_up_123',
  },
  hasDump: false,
  ...overrides,
});

const runRequestLogSuite = (label: string, createRepo: () => Promise<Repo>) => {
  test(`${label}: inserts, lists with cursor pagination, computes stats and RPM/TPM, and cleans up batches`, async () => {
    const repo = await createRepo();
    const bob = await repo.users.createNewUser({
      username: 'bob',
      passwordHash: null,
      isAdmin: false,
      createdAt: '2026-01-01T00:00:00.000Z',
      deletedAt: null,
    });
    await repo.apiKeys.save({
      id: 'key_admin',
      userId: 1,
      name: 'Admin Key',
      key: 'sk-admin',
      serverSecret: 'a'.repeat(64),
      createdAt: '2026-01-01T00:00:00.000Z',
      upstreamIds: null,
      enabled: true,
      deletedAt: null,
      dumpRetentionSeconds: null,
    });
    await repo.apiKeys.save({
      id: 'key_bob',
      userId: bob.id,
      name: 'Bob Key',
      key: 'sk-bob',
      serverSecret: 'b'.repeat(64),
      createdAt: '2026-01-01T00:00:00.000Z',
      upstreamIds: null,
      enabled: true,
      deletedAt: null,
      dumpRetentionSeconds: 3600,
    });

    const now = 1_700_000_100_000;
    await repo.requestLogs.insert(makeRecord({
      id: '01J00000000000000000000001',
      createdAt: now - 120_000,
      userId: 1,
      keyId: 'key_admin',
      model: 'claude-sonnet-4',
      requestedModel: 'sonnet',
      inputTokens: 100,
      outputTokens: 50,
      costNanodollars: 100_000,
      costUsd: '0.0001',
    }));
    await repo.requestLogs.insert(makeRecord({
      id: '01J00000000000000000000002',
      createdAt: now - 30_000,
      userId: bob.id,
      keyId: 'key_bob',
      model: 'gpt-4o',
      requestedModel: 'gpt-4o',
      outcome: 'upstream_error',
      status: 502,
      errorSummary: 'Upstream returned 502',
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      cacheWrite1hTokens: 0,
      costNanodollars: null,
      costUsd: null,
      hasDump: true,
    }));
    await repo.requestLogs.insert(makeRecord({
      id: '01J00000000000000000000003',
      createdAt: now - 10_000,
      userId: bob.id,
      keyId: 'key_bob',
      model: 'gpt-4o',
      requestedModel: 'gpt-4o',
      inputTokens: 200,
      outputTokens: 80,
      cacheReadTokens: 40,
      cacheWriteTokens: 15,
      cacheWrite1hTokens: 5,
      costNanodollars: 250_000,
      costUsd: '0.00025',
    }));

    const page1 = await repo.requestLogs.list({
      filter: { allowedUserIds: null },
      limit: 2,
      nowMs: now,
    });
    assertEquals(page1.records.map(r => r.id), ['01J00000000000000000000003', '01J00000000000000000000002']);
    assertEquals(page1.hasMore, true);
    assertEquals(page1.nextBefore, '01J00000000000000000000002');
    assertEquals(page1.records[0]?.username, 'bob');
    assertEquals(page1.records[0]?.keyName, 'Bob Key');

    const page2 = await repo.requestLogs.list({
      filter: { allowedUserIds: null },
      before: page1.nextBefore!,
      limit: 2,
      nowMs: now,
    });
    assertEquals(page2.records.map(r => r.id), ['01J00000000000000000000001']);
    assertEquals(page2.hasMore, false);

    // Offset-based pagination (page 2 of size 2) matches cursor page 2.
    const offsetPage2 = await repo.requestLogs.list({
      filter: { allowedUserIds: null },
      offset: 2,
      limit: 2,
      nowMs: now,
    });
    assertEquals(offsetPage2.records.map(r => r.id), ['01J00000000000000000000001']);
    assertEquals(offsetPage2.hasMore, false);

    // Scoped to Bob only
    const bobPage = await repo.requestLogs.list({
      filter: { allowedUserIds: [bob.id], failuresOnly: true },
      limit: 10,
      nowMs: now,
    });
    assertEquals(bobPage.records.map(r => r.id), ['01J00000000000000000000002']);

    // Site-wide stats + RPM/TPM (last 60s has records 2 and 3)
    const stats = await repo.requestLogs.stats({ allowedUserIds: null }, now);
    assertEquals(stats, {
      totalRequests: 3,
      errorRequests: 1,
      totalInputTokens: 300,
      totalOutputTokens: 130,
      totalCacheReadTokens: 60,
      totalCacheWriteTokens: 35,
      totalCostNanodollars: 350_000,
      totalCostUsd: '0.00035',
      rpm: 2,
      tpm: 280,
    });

    // Cleanup older than now - 60_000 removes only record 1
    assertEquals(await repo.requestLogs.countBefore(now - 60_000), 1);
    assertEquals(await repo.requestLogs.deleteBeforeBatch(now - 60_000, 10), 1);
    assertEquals(await repo.requestLogs.countBefore(now - 60_000), 0);

    // Detail lookup still returns usageDetail, while list() only includes it when requested.
    const detail = await repo.requestLogs.getById('01J00000000000000000000003', now);
    assertEquals(detail?.usageDetail?.metrics.length, 2);
    const listWithoutDetail = await repo.requestLogs.list({
      filter: { allowedUserIds: null },
      limit: 10,
      nowMs: now,
    });
    const listWithDetail = await repo.requestLogs.list({
      filter: { allowedUserIds: null },
      limit: 10,
      nowMs: now,
      includeUsageDetail: true,
    });
    if (label === 'SqlRepo') {
      assertEquals(listWithoutDetail.records.find(r => r.id === '01J00000000000000000000003')?.usageDetail, null);
    }
    assertEquals(listWithDetail.records.find(r => r.id === '01J00000000000000000000003')?.usageDetail?.metrics.length, 2);
  });

  test(`${label}: siteSettings persists request log configuration defaults and updates`, async () => {
    const repo = await createRepo();
    const initial = await repo.siteSettings.get();
    assertEquals(initial.requestLogs, DEFAULT_REQUEST_LOG_SETTINGS);

    await repo.siteSettings.save({
      siteName: 'Floway Lab',
      announcement: 'Welcome to Floway Lab',
      requestLogs: {
        enabled: false,
        retentionDays: 30,
        recordIp: false,
        userMaxRangeDays: 14,
        userExportEnabled: false,
      },
    });
    const updated = await repo.siteSettings.get();
    assertEquals(updated, {
      siteName: 'Floway Lab',
      announcement: 'Welcome to Floway Lab',
      requestLogs: {
        enabled: false,
        retentionDays: 30,
        recordIp: false,
        userMaxRangeDays: 14,
        userExportEnabled: false,
      },
    });
  });
};

runRequestLogSuite('SqlRepo', async () => new SqlRepo(await createSqliteTestDb()));
runRequestLogSuite('InMemoryRepo', () => Promise.resolve(new InMemoryRepo()));

test('nanodollar decimal helpers round half-up losslessly', () => {
  assertEquals(decimalUsdToNanodollars('0.000125'), 125_000);
  assertEquals(decimalUsdToNanodollars('1.2345678905'), 1_234_567_891);
  assertEquals(nanodollarsToDecimalUsd(125_000), '0.000125');
  assertEquals(nanodollarsToDecimalUsd(0), '0');

  const computed = computeUsageDetailCost([
    { metric: 'input_tokens', quantity: '1000', unitPrice: '0.0000025' },
    { metric: 'output_tokens', quantity: '500', unitPrice: '0.00001' },
  ]);
  assertEquals(computed.totalCostUsd, '0.0075');
  assertEquals(computed.totalCostNanodollars, 7_500_000);
});
