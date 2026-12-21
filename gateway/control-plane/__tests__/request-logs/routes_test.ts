import { test } from 'vitest';

import { requestApp, setupAppTest } from '../test-utils/app.ts';
import {
  DEFAULT_REQUEST_LOG_SETTINGS,
  type RequestLogDetail,
  type RequestLogListResponse,
  type RequestLogRecord,
  type RequestLogStats,
} from '@floway-dev/gateway-contracts';
import { assertEquals } from '@floway-dev/test-utils';

const makeLog = (overrides: Partial<RequestLogRecord>): RequestLogRecord => ({
  id: '01J10000000000000000000001',
  startedAt: Date.now() - 2_000,
  createdAt: Date.now() - 1_000,
  userId: 1,
  keyId: 'key_admin',
  upstreamId: null,
  method: 'POST',
  path: '/v1/chat/completions',
  operation: 'chat',
  requestedModel: 'gpt-4o',
  model: 'gpt-4o',
  targetApi: null,
  isStream: true,
  status: 200,
  outcome: 'ok',
  durationMs: 1_000,
  ttftMs: 200,
  tpotUs: 10_000,
  inputTokens: 120,
  outputTokens: 60,
  cacheReadTokens: 30,
  cacheWriteTokens: 10,
  cacheWrite1hTokens: 0,
  costNanodollars: 500_000,
  costUsd: '0.0005',
  usageDetail: {
    metrics: [
      { metric: 'input_tokens', quantity: '90', unitPrice: '0.000003', cost: '0.00027' },
      { metric: 'output_tokens', quantity: '60', unitPrice: '0.000003833', cost: '0.00023' },
    ],
  },
  errorSummary: null,
  adminMeta: {
    clientIp: '198.51.100.7',
    runtimeLocation: 'LOCAL',
    upstreamRequestId: 'up_req_1',
  },
  hasDump: false,
  ...overrides,
});

test('request logs enforce admin site-wide view, owner-only dumpAvailable, User.ViewStats grants, and field redaction', async () => {
  const { repo, adminSession, apiKey: seedKey } = await setupAppTest();
  const adminHeaders = { 'x-floway-session': adminSession };
  const adminKey = {
    id: 'key_admin',
    userId: 1,
    name: 'Admin Key',
    key: 'sk-admin-key',
    serverSecret: 'd'.repeat(64),
    createdAt: '2026-01-01T00:00:00.000Z',
    upstreamIds: null,
    enabled: true,
    deletedAt: null,
    dumpRetentionSeconds: null,
  };
  await repo.apiKeys.save(adminKey);
  void seedKey;
  const alice = await repo.users.createNewUser({
    username: 'alice',
    passwordHash: null,
    isAdmin: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    deletedAt: null,
  });
  const bob = await repo.users.createNewUser({
    username: 'bob',
    passwordHash: null,
    isAdmin: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    deletedAt: null,
  });
  const aliceKey = {
    id: 'key_alice',
    userId: alice.id,
    name: 'Alice Key',
    key: 'sk-alice-key',
    serverSecret: 'a'.repeat(64),
    createdAt: '2026-01-01T00:00:00.000Z',
    upstreamIds: null,
    enabled: true,
    deletedAt: null,
    dumpRetentionSeconds: 3600,
  };
  const bobKey = {
    id: 'key_bob',
    userId: bob.id,
    name: 'Bob Key',
    key: 'sk-bob-key',
    serverSecret: 'b'.repeat(64),
    createdAt: '2026-01-01T00:00:00.000Z',
    upstreamIds: null,
    enabled: true,
    deletedAt: null,
    dumpRetentionSeconds: null,
  };
  await repo.apiKeys.save(aliceKey);
  await repo.apiKeys.save(bobKey);
  await repo.upstreams.insert({
    upstream: {
      id: 'up_secret',
      name: 'Secret Provider',
      kind: 'openai-compatible',
      hue: 210,
      enabled: true,
      usageRefreshIntervalMinutes: 0,
      sortOrder: 0,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      optionOverrides: {},
      disabledPublicModelIds: [],
      proxyFallbackList: [],
      modelPrefix: null,
      config: { baseUrl: 'https://api.example.com/v1', apiKey: 'sk-up' },
      state: {},
    },
  });

  const now = Date.now();
  await repo.requestLogs.insert(makeLog({
    id: '01J10000000000000000000001',
    createdAt: now - 20_000,
    userId: 1,
    keyId: adminKey.id,
    upstreamId: 'up_secret',
  }));
  await repo.requestLogs.insert(makeLog({
    id: '01J10000000000000000000002',
    createdAt: now - 10_000,
    userId: alice.id,
    keyId: aliceKey.id,
    upstreamId: 'up_secret',
    hasDump: true,
  }));
  await repo.requestLogs.insert(makeLog({
    id: '01J10000000000000000000003',
    createdAt: now - 5_000,
    userId: bob.id,
    keyId: bobKey.id,
    upstreamId: 'up_secret',
    outcome: 'upstream_error',
    status: 502,
    errorSummary: 'Upstream returned HTTP 502',
  }));

  // 1. Admin sees all 3 logs + adminMeta, but dumpAvailable is false on Alice's key.
  const adminRes = await requestApp('/api/request-logs?view=all&include_facets=true', {
    headers: adminHeaders,
  });
  assertEquals(adminRes.status, 200);
  const adminBody = await adminRes.json() as RequestLogListResponse;
  assertEquals(adminBody.canViewAll, true);
  assertEquals(adminBody.isAdmin, true);
  assertEquals(adminBody.records.map(r => r.id), [
    '01J10000000000000000000003',
    '01J10000000000000000000002',
    '01J10000000000000000000001',
  ]);
  const aliceRowForAdmin = adminBody.records.find(r => r.id === '01J10000000000000000000002')!;
  assertEquals(aliceRowForAdmin.hasDump, true);
  assertEquals(aliceRowForAdmin.dumpAvailable, false);
  assertEquals(aliceRowForAdmin.adminMeta?.clientIp, '198.51.100.7');
  assertEquals(aliceRowForAdmin.upstream?.name, 'Secret Provider');
  assertEquals(adminBody.facets?.upstreams.some(u => u.name === 'Secret Provider'), true);

  // Admin can paginate by page + limit and filter by outcome=ok vs failures=true.
  const adminPage2Res = await requestApp('/api/request-logs?view=all&page=2&limit=2', {
    headers: adminHeaders,
  });
  assertEquals(adminPage2Res.status, 200);
  const adminPage2Body = await adminPage2Res.json() as RequestLogListResponse;
  assertEquals(adminPage2Body.page, 2);
  assertEquals(adminPage2Body.limit, 2);
  assertEquals(adminPage2Body.records.map(r => r.id), ['01J10000000000000000000001']);
  assertEquals(adminPage2Body.hasMore, false);

  const adminOkRes = await requestApp('/api/request-logs?view=all&outcome=ok', {
    headers: adminHeaders,
  });
  assertEquals(((await adminOkRes.json()) as RequestLogListResponse).records.map(r => r.id), [
    '01J10000000000000000000002',
    '01J10000000000000000000001',
  ]);

  // Admin can switch to view=self.
  const adminSelfRes = await requestApp('/api/request-logs?view=self', {
    headers: adminHeaders,
  });
  assertEquals(((await adminSelfRes.json()) as RequestLogListResponse).records.map(r => r.id), [
    '01J10000000000000000000001',
  ]);

  // 2. Alice sees only her own log, has dumpAvailable=true, adminMeta=null, and upstream is hidden.
  const aliceRes = await requestApp('/api/request-logs?include_facets=true', {
    headers: { 'x-api-key': aliceKey.key },
  });
  assertEquals(aliceRes.status, 200);
  const aliceBody = await aliceRes.json() as RequestLogListResponse;
  assertEquals(aliceBody.canViewAll, false);
  assertEquals(aliceBody.records.map(r => r.id), ['01J10000000000000000000002']);
  assertEquals(aliceBody.records[0]!.dumpAvailable, true);
  assertEquals(aliceBody.records[0]!.adminMeta, null);
  assertEquals(aliceBody.records[0]!.upstream, null);
  assertEquals(aliceBody.facets?.upstreams, []);

  // Alice cannot filter by upstream_id or search by upstream name.
  assertEquals((await requestApp('/api/request-logs?upstream_id=up_secret', {
    headers: { 'x-api-key': aliceKey.key },
  })).status, 403);
  const aliceSearchUpstreamRes = await requestApp('/api/request-logs?q=Secret+Provider', {
    headers: { 'x-api-key': aliceKey.key },
  });
  assertEquals(((await aliceSearchUpstreamRes.json()) as RequestLogListResponse).records, []);

  // Alice cannot filter by Bob's user_id or read Bob's detail.
  assertEquals((await requestApp(`/api/request-logs?user_id=${bob.id}`, {
    headers: { 'x-api-key': aliceKey.key },
  })).status, 403);
  assertEquals((await requestApp('/api/request-logs/01J10000000000000000000003', {
    headers: { 'x-api-key': aliceKey.key },
  })).status, 404);

  // 3. Grant Alice User.ViewStats on Bob -> Alice can now see Bob's logs, still without adminMeta.
  await repo.accessRecords.save({
    principal: { kind: 'user', id: alice.id },
    scope: { kind: 'user', userId: bob.id },
    sortOrder: 0,
    values: { 'User.ViewStats': true },
  });
  const aliceGrantedRes = await requestApp('/api/request-logs?view=all', {
    headers: { 'x-api-key': aliceKey.key },
  });
  const aliceGrantedBody = await aliceGrantedRes.json() as RequestLogListResponse;
  assertEquals(aliceGrantedBody.canViewAll, true);
  assertEquals(aliceGrantedBody.records.map(r => r.id), [
    '01J10000000000000000000003',
    '01J10000000000000000000002',
  ]);
  assertEquals(aliceGrantedBody.records[0]!.adminMeta, null);

  const bobDetailForAlice = await requestApp('/api/request-logs/01J10000000000000000000003', {
    headers: { 'x-api-key': aliceKey.key },
  });
  assertEquals(bobDetailForAlice.status, 200);
  assertEquals(((await bobDetailForAlice.json()) as RequestLogDetail).adminMeta, null);

  // 4. Stats endpoint reflects scope.
  const statsRes = await requestApp('/api/request-logs/stats?view=all', {
    headers: adminHeaders,
  });
  assertEquals(statsRes.status, 200);
  const stats = await statsRes.json() as RequestLogStats;
  assertEquals(stats.totalRequests, 3);
  assertEquals(stats.errorRequests, 1);
  assertEquals(stats.rpm, 3);
});

test('request log settings, export gating, and admin cleanup work end-to-end', async () => {
  const { repo, adminSession } = await setupAppTest();
  const adminHeaders = { 'x-floway-session': adminSession };
  const user = await repo.users.createNewUser({
    username: 'viewer',
    passwordHash: null,
    isAdmin: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    deletedAt: null,
  });
  const userKey = {
    id: 'key_viewer',
    userId: user.id,
    name: 'Viewer Key',
    key: 'sk-viewer-key',
    serverSecret: 'c'.repeat(64),
    createdAt: '2026-01-01T00:00:00.000Z',
    upstreamIds: null,
    enabled: true,
    deletedAt: null,
    dumpRetentionSeconds: null,
  };
  await repo.apiKeys.save(userKey);

  // Public site settings stays minimal.
  const publicSettings = await requestApp('/api/site-settings', {});
  assertEquals(await publicSettings.json(), { site_name: null, announcement: null });

  // Request log settings are admin-only.
  assertEquals((await requestApp('/api/site-settings/request-logs', {
    headers: { 'x-api-key': userKey.key },
  })).status, 403);

  const initialSettingsRes = await requestApp('/api/site-settings/request-logs', {
    headers: adminHeaders,
  });
  assertEquals(initialSettingsRes.status, 200);
  assertEquals(await initialSettingsRes.json(), {
    enabled: DEFAULT_REQUEST_LOG_SETTINGS.enabled,
    retention_days: DEFAULT_REQUEST_LOG_SETTINGS.retentionDays,
    record_ip: DEFAULT_REQUEST_LOG_SETTINGS.recordIp,
    user_max_range_days: DEFAULT_REQUEST_LOG_SETTINGS.userMaxRangeDays,
    user_export_enabled: DEFAULT_REQUEST_LOG_SETTINGS.userExportEnabled,
  });

  // Disable user export and set retention_days = 14.
  const updateRes = await requestApp('/api/site-settings/request-logs', {
    method: 'PUT',
    headers: { ...adminHeaders, 'content-type': 'application/json' },
    body: JSON.stringify({
      enabled: true,
      retention_days: 14,
      record_ip: false,
      user_max_range_days: 30,
      user_export_enabled: false,
    }),
  });
  assertEquals(updateRes.status, 200);

  // Regular user export is now forbidden, admin export still works.
  assertEquals((await requestApp('/api/request-logs/export', {
    headers: { 'x-api-key': userKey.key },
  })).status, 403);

  const now = Date.now();
  await repo.requestLogs.insert(makeLog({
    id: '01J10000000000000000000010',
    createdAt: now - 5_000,
    userId: user.id,
    keyId: userKey.id,
  }));
  const adminExport = await requestApp('/api/request-logs/export?view=all', {
    headers: adminHeaders,
  });
  assertEquals(adminExport.status, 200);
  const lines = (await adminExport.text()).trim().split('\n');
  assertEquals(lines.length, 1);
  assertEquals((JSON.parse(lines[0]!) as RequestLogDetail).id, '01J10000000000000000000010');

  // Cleanup is admin-only.
  assertEquals((await requestApp('/api/request-logs/cleanup', {
    method: 'POST',
    headers: { 'x-api-key': userKey.key, 'content-type': 'application/json' },
    body: JSON.stringify({ before_ms: now }),
  })).status, 403);

  const cleanupRes = await requestApp('/api/request-logs/cleanup', {
    method: 'POST',
    headers: { ...adminHeaders, 'content-type': 'application/json' },
    body: JSON.stringify({ before_ms: now }),
  });
  assertEquals(cleanupRes.status, 200);
  assertEquals(await cleanupRes.json(), { deleted: 1, hasMore: false });
});
