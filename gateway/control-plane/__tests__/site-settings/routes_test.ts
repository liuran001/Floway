import { test } from 'vitest';

import { requestApp, setupAppTest } from '../test-utils/app.ts';
import { assertEquals } from '@floway-dev/test-utils';

const getSettings = (headers: Record<string, string> = {}) =>
  requestApp('/api/site-settings', { headers });

test('an admin stores the site name and announcement and the public read reflects them', async () => {
  const { adminSession } = await setupAppTest();

  const put = await requestApp('/api/site-settings', {
    method: 'PUT',
    headers: { 'content-type': 'application/json', 'x-floway-session': adminSession },
    body: JSON.stringify({ site_name: '  Menci Gateway  ', announcement: '  **Maintenance** at 02:00 UTC  ' }),
  });

  assertEquals(put.status, 200);
  assertEquals(await put.json(), { site_name: 'Menci Gateway', announcement: '**Maintenance** at 02:00 UTC' });
  assertEquals(await (await getSettings()).json(), { site_name: 'Menci Gateway', announcement: '**Maintenance** at 02:00 UTC' });
});

test('clearing the name and announcement restores the built-in defaults', async () => {
  const { adminSession } = await setupAppTest();
  const put = (body: { site_name: string | null; announcement?: string | null }) => requestApp('/api/site-settings', {
    method: 'PUT',
    headers: { 'content-type': 'application/json', 'x-floway-session': adminSession },
    body: JSON.stringify(body),
  });

  await put({ site_name: 'Temp', announcement: 'Notice' });
  const cleared = await put({ site_name: '   ', announcement: '   ' });

  assertEquals(cleared.status, 200);
  assertEquals(await cleared.json(), { site_name: null, announcement: null });
  assertEquals(await (await getSettings()).json(), { site_name: null, announcement: null });
});

test('system status endpoint is admin-only and reports runtime, counts, and log policy', async () => {
  const { repo, adminSession } = await setupAppTest();
  const member = await repo.users.createNewUser({
    username: 'member',
    passwordHash: null,
    isAdmin: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    deletedAt: null,
  });
  const memberSession = await repo.sessions.create(member.id);

  const memberRes = await requestApp('/api/system/status', {
    headers: { 'x-floway-session': memberSession.id },
  });
  assertEquals(memberRes.status, 403);

  const adminRes = await requestApp('/api/system/status', {
    headers: { 'x-floway-session': adminSession },
  });
  assertEquals(adminRes.status, 200);
  const body = await adminRes.json() as {
    runtime: { kind: string; location: string };
    counts: { upstreamsTotal: number; upstreamsEnabled: number; usersTotal: number; apiKeysActive: number };
    requestLogs: { enabled: boolean; retentionDays: number | null; recordIp: boolean };
  };
  assertEquals(body.runtime.kind === 'node' || body.runtime.kind === 'cloudflare', true);
  assertEquals(body.counts.usersTotal >= 2, true);
  assertEquals(body.requestLogs.enabled, true);
});
