import { afterEach, describe, expect, test, vi } from 'vitest';

import { generateTotpCode } from '../../src/auth/totp.ts';
import { requestApp, setupAppTest } from '../test-utils/app.ts';
import { encodeBase64 } from '@floway-dev/json-shared';
import { initEnv } from '@floway-dev/platform';
import { assertEquals } from '@floway-dev/test-utils';

const GITHUB_CLIENT_ID = 'github-client-id';
const GITHUB_CLIENT_SECRET = 'github-client-secret';
const GITHUB_TOKEN_URL = 'https://github.test/login/oauth/access_token';
const GITHUB_USER_URL = 'https://github.test/user';
const LINUXDO_CLIENT_ID = 'linuxdo-client-id';
const LINUXDO_CLIENT_SECRET = 'linuxdo-client-secret';
const LINUXDO_TOKEN_URL = 'https://linuxdo.test/oauth2/token';
const LINUXDO_USER_URL = 'https://linuxdo.test/api/user';
const SITE_URL = 'https://oapi.obdo.cc';

const configureEnv = (overrides: Record<string, string> = {}): void => {
  const values: Record<string, string> = {
    ADMIN_KEY: 'admin-test-key',
    NODE_ENV: process.env.NODE_ENV ?? '',
    OAUTH_SITE_URL: SITE_URL,
    GITHUB_OAUTH_CLIENT_ID: GITHUB_CLIENT_ID,
    GITHUB_OAUTH_CLIENT_SECRET: GITHUB_CLIENT_SECRET,
    GITHUB_OAUTH_TOKEN_URL: GITHUB_TOKEN_URL,
    GITHUB_OAUTH_USER_URL: GITHUB_USER_URL,
    LINUXDO_OAUTH_CLIENT_ID: LINUXDO_CLIENT_ID,
    LINUXDO_OAUTH_CLIENT_SECRET: LINUXDO_CLIENT_SECRET,
    LINUXDO_OAUTH_TOKEN_URL: LINUXDO_TOKEN_URL,
    LINUXDO_OAUTH_USER_URL: LINUXDO_USER_URL,
    ...overrides,
  };
  initEnv(name => values[name] ?? '');
};

interface FetchCall {
  readonly url: string;
  readonly init: RequestInit | undefined;
}

const stubProviderFetch = (handlers: Record<string, () => Response>): FetchCall[] => {
  const calls: FetchCall[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    calls.push({ url, init });
    const handler = handlers[url];
    if (!handler) throw new Error(`unexpected fetch: ${url}`);
    return handler();
  }));
  return calls;
};

const startState = async (provider: string): Promise<{ state: string; location: URL }> => {
  const response = await requestApp(`/api/oauth/${provider}/start`, {});
  assertEquals(response.status, 302);
  const location = new URL(response.headers.get('location')!);
  return { state: location.searchParams.get('state') ?? '', location };
};

const jsonRequest = (path: string, init: RequestInit = {}) =>
  requestApp(path, { ...init, headers: { accept: 'application/json', ...init.headers } });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('OAuth provider discovery', () => {
  test('lists only configured providers', async () => {
    await setupAppTest();
    configureEnv({ GITHUB_OAUTH_CLIENT_SECRET: '', LINUXDO_OAUTH_CLIENT_ID: '' });
    const response = await requestApp('/api/oauth/providers', {});
    assertEquals(response.status, 200);
    assertEquals(await response.json(), { providers: [] });

    configureEnv();
    const configured = await requestApp('/api/oauth/providers', {});
    assertEquals(await configured.json(), {
      providers: [
        { id: 'github', name: 'GitHub' },
        { id: 'linuxdo', name: 'LinuxDO' },
      ],
    });
  });

  test('rejects unknown and unconfigured providers', async () => {
    await setupAppTest();
    configureEnv({ GITHUB_OAUTH_CLIENT_ID: '' });
    const unknown = await requestApp('/api/oauth/gitlab/start', {});
    assertEquals(unknown.status, 404);
    const unconfigured = await requestApp('/api/oauth/github/start', {});
    assertEquals(unconfigured.status, 404);
  });
});

describe('GitHub OAuth login', () => {
  test('start redirects to GitHub with client id, scope, and a stored state', async () => {
    await setupAppTest();
    configureEnv();
    const { state, location } = await startState('github');
    assertEquals(location.origin + location.pathname, 'https://github.com/login/oauth/authorize');
    assertEquals(location.searchParams.get('client_id'), GITHUB_CLIENT_ID);
    assertEquals(location.searchParams.get('scope'), 'user:email');
    assertEquals(location.searchParams.get('redirect_uri'), null);
    expect(state).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  test('callback creates an unprivileged user, links the identity, and issues a dashboard session', async () => {
    const { repo } = await setupAppTest();
    configureEnv();
    const calls = stubProviderFetch({
      [GITHUB_TOKEN_URL]: () => Response.json({ access_token: 'gh-access-token' }),
      [GITHUB_USER_URL]: () => Response.json({ id: 987654, login: 'octocat', name: 'The Octocat' }),
    });
    const { state } = await startState('github');

    const response = await jsonRequest(`/api/oauth/github?code=gh-code&state=${state}`);
    assertEquals(response.status, 200);
    const body = await response.json() as { token: string; user: { id: number; username: string; isAdmin: boolean } };
    expect(body.token).toMatch(/^[0-9a-f]{64}$/);
    assertEquals(body.user.username, 'octocat');
    assertEquals(body.user.isAdmin, false);

    const tokenCall = calls.find(call => call.url === GITHUB_TOKEN_URL);
    assertEquals(tokenCall?.init?.method, 'POST');
    assertEquals(JSON.parse(String(tokenCall?.init?.body)), {
      client_id: GITHUB_CLIENT_ID,
      client_secret: GITHUB_CLIENT_SECRET,
      code: 'gh-code',
    });

    const user = await repo.users.getById(body.user.id);
    assertEquals(user?.passwordHash, null);
    const identity = await repo.oauthIdentities.findByProviderUserId('github', '987654');
    assertEquals(identity?.userId, body.user.id);
    assertEquals((await repo.oauthIdentities.listByUserId(body.user.id)).length, 1);

    const me = await requestApp('/auth/me', { headers: { 'x-floway-session': body.token } });
    assertEquals(me.status, 200);
    assertEquals((await me.json()).user.id, body.user.id);

    // The state was consumed, so a replay fails before reaching the provider.
    const replay = await jsonRequest(`/api/oauth/github?code=gh-code&state=${state}`);
    assertEquals(replay.status, 400);
  });

  test('callback reuses an existing binding without creating another user', async () => {
    const { repo } = await setupAppTest();
    configureEnv();
    await repo.oauthIdentities.link({
      userId: 2,
      provider: 'github',
      providerUserId: '555',
      createdAt: '2026-01-01T00:00:00.000Z',
    });
    stubProviderFetch({
      [GITHUB_TOKEN_URL]: () => Response.json({ access_token: 'gh-access-token' }),
      [GITHUB_USER_URL]: () => Response.json({ id: 555, login: 'renamed-elsewhere' }),
    });
    const { state } = await startState('github');

    const response = await jsonRequest(`/api/oauth/github?code=gh-code&state=${state}`);
    assertEquals(response.status, 200);
    const body = await response.json() as { user: { id: number; username: string } };
    assertEquals(body.user.id, 2);
    assertEquals(body.user.username, 'tester');
    assertEquals((await repo.users.list()).length, 2);
  });

  test('callback derives a free username when the provider login collides or has invalid characters', async () => {
    const { repo } = await setupAppTest();
    configureEnv();
    stubProviderFetch({
      [GITHUB_TOKEN_URL]: () => Response.json({ access_token: 'gh-access-token' }),
      [GITHUB_USER_URL]: () => Response.json({ id: 111, login: 'Tester' }),
    });
    const first = await startState('github');
    const firstResponse = await jsonRequest(`/api/oauth/github?code=gh-code&state=${first.state}`);
    const firstBody = await firstResponse.json() as { user: { username: string } };
    assertEquals(firstBody.user.username, 'Tester-2');

    stubProviderFetch({
      [GITHUB_TOKEN_URL]: () => Response.json({ access_token: 'gh-access-token' }),
      [GITHUB_USER_URL]: () => Response.json({ id: 222, login: 'bad name!' }),
    });
    const second = await startState('github');
    const secondResponse = await jsonRequest(`/api/oauth/github?code=gh-code&state=${second.state}`);
    const secondBody = await secondResponse.json() as { user: { username: string } };
    assertEquals(secondBody.user.username, 'bad-name');
    assertEquals((await repo.users.list()).length, 4);
  });

  test('callback rejects deleted users, provider errors, missing parameters, and mismatched state', async () => {
    const { repo } = await setupAppTest();
    configureEnv();
    await repo.oauthIdentities.link({
      userId: 2,
      provider: 'github',
      providerUserId: '777',
      createdAt: '2026-01-01T00:00:00.000Z',
    });
    await repo.users.softDelete(2);
    stubProviderFetch({
      [GITHUB_TOKEN_URL]: () => Response.json({ access_token: 'gh-access-token' }),
      [GITHUB_USER_URL]: () => Response.json({ id: 777, login: 'deleted-user' }),
    });
    const deleted = await startState('github');
    const deletedResponse = await jsonRequest(`/api/oauth/github?code=gh-code&state=${deleted.state}`);
    assertEquals(deletedResponse.status, 403);

    const providerError = await jsonRequest('/api/oauth/github?error=access_denied&error_description=User%20denied');
    assertEquals(providerError.status, 400);
    assertEquals(await providerError.json(), { error: 'User denied' });

    const missing = await jsonRequest('/api/oauth/github');
    assertEquals(missing.status, 400);

    const mismatched = await startState('github');
    const linuxdoState = await startState('linuxdo');
    const crossProvider = await jsonRequest(`/api/oauth/github?code=gh-code&state=${linuxdoState.state}`);
    assertEquals(crossProvider.status, 400);
    expect(mismatched.state).not.toBe(linuxdoState.state);
  });

  test('callback forwards browser navigations to the SPA callback route without exchanging the code', async () => {
    await setupAppTest();
    configureEnv();
    const calls = stubProviderFetch({});
    const response = await requestApp('/api/oauth/github?code=gh-code&state=state-1', {
      headers: { accept: 'text/html,application/xhtml+xml' },
    });
    assertEquals(response.status, 302);
    assertEquals(response.headers.get('location'), `${SITE_URL}/oauth/github?code=gh-code&state=state-1`);
    assertEquals(calls.length, 0);
  });

  test('callback surfaces provider token failures as 502', async () => {
    await setupAppTest();
    configureEnv();
    stubProviderFetch({
      [GITHUB_TOKEN_URL]: () => Response.json({ error: 'bad_verification_code', error_description: 'The code passed is incorrect or expired.' }, { status: 200 }),
    });
    const { state } = await startState('github');
    const response = await jsonRequest(`/api/oauth/github?code=bad&state=${state}`);
    assertEquals(response.status, 502);
    expect((await response.json() as { error: string }).error).toContain('bad_verification_code');
  });
});

describe('LinuxDO OAuth login', () => {
  test('start sends redirect_uri and callback exchanges with basic auth and sanitizes usernames', async () => {
    const { repo } = await setupAppTest();
    configureEnv();
    const calls = stubProviderFetch({
      [LINUXDO_TOKEN_URL]: () => Response.json({ access_token: 'linuxdo-access-token' }),
      [LINUXDO_USER_URL]: () => Response.json({ id: 4242, username: '月', name: 'Luna' }),
    });
    const { state, location } = await startState('linuxdo');
    assertEquals(location.origin + location.pathname, 'https://connect.linux.do/oauth2/authorize');
    assertEquals(location.searchParams.get('response_type'), 'code');
    assertEquals(location.searchParams.get('client_id'), LINUXDO_CLIENT_ID);
    assertEquals(location.searchParams.get('redirect_uri'), `${SITE_URL}/oauth/linuxdo`);

    const response = await jsonRequest(`/api/oauth/linuxdo?code=linuxdo-code&state=${state}`);
    assertEquals(response.status, 200);
    const body = await response.json() as { user: { id: number; username: string } };
    assertEquals(body.user.username, 'linuxdo_4242');

    const tokenCall = calls.find(call => call.url === LINUXDO_TOKEN_URL);
    assertEquals(tokenCall?.init?.method, 'POST');
    const headers = tokenCall?.init?.headers as Record<string, string>;
    assertEquals(headers.authorization, `Basic ${encodeBase64(new TextEncoder().encode(`${LINUXDO_CLIENT_ID}:${LINUXDO_CLIENT_SECRET}`))}`);
    const form = new URLSearchParams(String(tokenCall?.init?.body));
    assertEquals(form.get('grant_type'), 'authorization_code');
    assertEquals(form.get('code'), 'linuxdo-code');
    assertEquals(form.get('redirect_uri'), `${SITE_URL}/oauth/linuxdo`);

    const identity = await repo.oauthIdentities.findByProviderUserId('linuxdo', '4242');
    assertEquals(identity?.userId, body.user.id);
  });

  test('honors redirect URI overrides in both the authorize URL and token exchange', async () => {
    await setupAppTest();
    configureEnv({ LINUXDO_OAUTH_REDIRECT_URI: `${SITE_URL}/api/oauth/linuxdo` });
    const calls = stubProviderFetch({
      [LINUXDO_TOKEN_URL]: () => Response.json({ access_token: 'linuxdo-access-token' }),
      [LINUXDO_USER_URL]: () => Response.json({ id: 99, username: 'linuxdo-user' }),
    });
    const { state, location } = await startState('linuxdo');
    assertEquals(location.searchParams.get('redirect_uri'), `${SITE_URL}/api/oauth/linuxdo`);

    const response = await jsonRequest(`/api/oauth/linuxdo?code=linuxdo-code&state=${state}`);
    assertEquals(response.status, 200);
    const tokenCall = calls.find(call => call.url === LINUXDO_TOKEN_URL);
    const form = new URLSearchParams(String(tokenCall?.init?.body));
    assertEquals(form.get('redirect_uri'), `${SITE_URL}/api/oauth/linuxdo`);
  });
});

describe('OAuth security and group assignment', () => {
  test('requires TOTP 2FA when a linked OAuth user has confirmed 2FA and bypasses legacy password gate after 2FA', async () => {
    const { repo } = await setupAppTest();
    configureEnv();
    const existingUser = (await repo.users.getById(2))!;
    await repo.users.save({ ...existingUser, passwordChangeRequired: true });
    await repo.oauthIdentities.link({
      userId: 2,
      provider: 'github',
      providerUserId: '1717',
      createdAt: '2026-01-01T00:00:00.000Z',
    });
    const secret = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
    await repo.userTotp.save({
      userId: 2,
      secret,
      confirmedAt: '2026-01-01T00:00:00.000Z',
      lastUsedStep: 0,
      createdAt: '2026-01-01T00:00:00.000Z',
    });
    stubProviderFetch({
      [GITHUB_TOKEN_URL]: () => Response.json({ access_token: 'gh-access-token' }),
      [GITHUB_USER_URL]: () => Response.json({ id: 1717, login: 'kimmy' }),
    });
    const { state } = await startState('github');

    const callbackRes = await jsonRequest(`/api/oauth/github?code=gh-code&state=${state}`);
    assertEquals(callbackRes.status, 200);
    const challengeBody = await callbackRes.json() as { requiresTwoFactor: true; challengeToken: string };
    assertEquals(challengeBody.requiresTwoFactor, true);
    expect(challengeBody.challengeToken).toMatch(/^[0-9a-f]{64}$/);

    const code = (await generateTotpCode(secret, Math.floor(Date.now() / 30_000)))!;
    const twoFaRes = await requestApp('/auth/login/2fa', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ challengeToken: challengeBody.challengeToken, code }),
    });
    assertEquals(twoFaRes.status, 200);
    const sessionBody = await twoFaRes.json() as { token: string; user: { id: number; passwordChangeRequired?: boolean } };
    assertEquals(sessionBody.user.id, 2);
    assertEquals(sessionBody.user.passwordChangeRequired, undefined);

    // OAuth session is not trapped behind /change-password, while the user's DB flag stays intact.
    const keysRes = await requestApp('/api/keys', { headers: { 'x-floway-session': sessionBody.token } });
    assertEquals(keysRes.status, 200);
    assertEquals((await repo.users.getById(2))?.passwordChangeRequired, true);
  });

  test('assigns new OAuth users to OAUTH_DEFAULT_GROUP and respects OAUTH_ALLOW_SIGNUP=false', async () => {
    const { repo } = await setupAppTest();
    const defaultGroup = await repo.groups.create('newapi-users', 210);
    configureEnv({ OAUTH_DEFAULT_GROUP: 'newapi-users' });
    stubProviderFetch({
      [GITHUB_TOKEN_URL]: () => Response.json({ access_token: 'gh-access-token' }),
      [GITHUB_USER_URL]: () => Response.json({ id: 9001, login: 'newbie' }),
    });
    const first = await startState('github');
    const createdRes = await jsonRequest(`/api/oauth/github?code=gh-code&state=${first.state}`);
    assertEquals(createdRes.status, 200);
    const createdBody = await createdRes.json() as { user: { id: number } };
    assertEquals(await repo.groups.listIdsByUserId(createdBody.user.id), [defaultGroup.id]);

    configureEnv({ OAUTH_ALLOW_SIGNUP: 'false' });
    stubProviderFetch({
      [GITHUB_TOKEN_URL]: () => Response.json({ access_token: 'gh-access-token' }),
      [GITHUB_USER_URL]: () => Response.json({ id: 9002, login: 'blocked-newbie' }),
    });
    const second = await startState('github');
    const blockedRes = await jsonRequest(`/api/oauth/github?code=gh-code&state=${second.state}`);
    assertEquals(blockedRes.status, 403);
  });
});
