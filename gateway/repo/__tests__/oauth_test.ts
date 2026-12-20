import { expect, test } from 'vitest';

import { SqlRepo } from '../src/sql.ts';
import type { Repo } from '../src/types.ts';
import { InMemoryRepo } from './memory.ts';
import { createSqliteTestDb } from './test-sqlite.ts';
import { assertEquals } from '@floway-dev/test-utils';

const REPO_BACKENDS: Array<readonly [string, () => Promise<Repo>]> = [
  ['memory', async () => new InMemoryRepo()],
  ['sql', async () => new SqlRepo(await createSqliteTestDb())],
];

for (const [backend, makeRepo] of REPO_BACKENDS) {
  test(`[${backend}] oauth identities link, reject duplicate links, upsert, list, and cascade delete`, async () => {
    const repo = await makeRepo();
    const identity = {
      userId: 1,
      provider: 'github',
      providerUserId: '42',
      createdAt: '2026-01-01T00:00:00.000Z',
    };

    const linked = await repo.oauthIdentities.link(identity);
    assertEquals(linked, { ...identity, id: 1 });
    assertEquals(await repo.oauthIdentities.findByProviderUserId('github', '42'), linked);
    assertEquals(await repo.oauthIdentities.findByProviderUserId('linuxdo', '42'), null);

    await expect(repo.oauthIdentities.link({
      userId: 2,
      provider: 'github',
      providerUserId: '42',
      createdAt: '2026-01-02T00:00:00.000Z',
    })).rejects.toThrow();

    const upserted = await repo.oauthIdentities.upsert({
      userId: 2,
      provider: 'github',
      providerUserId: '42',
      createdAt: '2026-01-03T00:00:00.000Z',
    });
    assertEquals(upserted, { id: 1, userId: 2, provider: 'github', providerUserId: '42', createdAt: '2026-01-03T00:00:00.000Z' });

    await repo.oauthIdentities.link({ userId: 1, provider: 'linuxdo', providerUserId: '7', createdAt: '2026-01-01T00:00:00.000Z' });
    assertEquals((await repo.oauthIdentities.listByUserId(1)).map(row => row.provider), ['linuxdo']);
    assertEquals((await repo.oauthIdentities.listAll()).length, 2);

    await repo.oauthIdentities.deleteByUserId(2);
    assertEquals(await repo.oauthIdentities.findByProviderUserId('github', '42'), null);
    assertEquals((await repo.oauthIdentities.listAll()).length, 1);

    await repo.oauthIdentities.deleteAll();
    assertEquals(await repo.oauthIdentities.listAll(), []);
  });

  test(`[${backend}] oauth states are single-use, provider-bound, and expire`, async () => {
    const repo = await makeRepo();
    const state = {
      state: 'state-1',
      provider: 'github',
      redirectUri: 'https://oapi.obdo.cc/oauth/github',
      expiresAt: '2026-01-01T00:10:00.000Z',
      createdAt: '2026-01-01T00:00:00.000Z',
    };
    await repo.oauthStates.create(state);

    assertEquals(await repo.oauthStates.consume('state-1', 'linuxdo', '2026-01-01T00:05:00.000Z'), null);
    assertEquals(await repo.oauthStates.consume('state-1', 'github', '2026-01-01T00:10:00.000Z'), null);
    assertEquals(await repo.oauthStates.consume('state-1', 'github', '2026-01-01T00:05:00.000Z'), state);
    assertEquals(await repo.oauthStates.consume('state-1', 'github', '2026-01-01T00:05:00.000Z'), null);

    await repo.oauthStates.create({ ...state, state: 'state-2', expiresAt: '2026-01-01T00:01:00.000Z' });
    await repo.oauthStates.deleteExpired('2026-01-01T00:05:00.000Z');
    assertEquals(await repo.oauthStates.consume('state-2', 'github', '2026-01-01T00:00:30.000Z'), null);

    await repo.oauthStates.create({ ...state, state: 'state-3' });
    await repo.oauthStates.deleteAll();
    assertEquals(await repo.oauthStates.consume('state-3', 'github', '2026-01-01T00:05:00.000Z'), null);
  });
}
