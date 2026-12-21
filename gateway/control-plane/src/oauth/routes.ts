import type { Context } from 'hono';
import { z } from 'zod';

import { completeLoginResponse } from '../auth/session.ts';
import { USERNAME_PATTERN } from '../schemas.ts';
import {
  getOAuthProvider,
  listConfiguredOAuthProviders,
  oauthRedirectUri,
  oauthSiteOrigin,
  OAUTH_STATE_TTL_MS,
  type OAuthProvider,
  type OAuthProviderProfile,
} from './providers.ts';
import { getRepo, type User } from '@floway-dev/gateway-repo';
import type { CtxWithQuery } from '@floway-dev/gateway-runtime';
import { encodeBase64url } from '@floway-dev/json-shared';
import { getEnvOptional } from '@floway-dev/platform';

export const oauthCallbackQuerySchema = z.object({
  code: z.string().optional(),
  state: z.string().optional(),
  error: z.string().optional(),
  error_description: z.string().optional(),
});

const normalizeUsername = (raw: string): string =>
  raw.trim().replace(/[^a-zA-Z0-9_.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64);

const allocateOAuthUsername = async (provider: OAuthProvider, profile: OAuthProviderProfile): Promise<string> => {
  const repo = getRepo();
  const fallback = normalizeUsername(`${provider.id}_${profile.providerUserId}`);
  const preferred = normalizeUsername(profile.username);
  const base = preferred !== '' && USERNAME_PATTERN.test(preferred)
    ? preferred
    : (USERNAME_PATTERN.test(fallback) ? fallback : 'oauth-user');
  if (!(await repo.users.findByUsername(base))) return base;
  for (let suffix = 2; suffix <= 999; suffix++) {
    const suffixText = `-${suffix}`;
    const candidate = `${base.slice(0, 64 - suffixText.length)}${suffixText}`;
    if (!(await repo.users.findByUsername(candidate))) return candidate;
  }
  throw new Error('Unable to allocate a username for this OAuth account');
};

const isOAuthSignupAllowed = (): boolean => {
  const raw = getEnvOptional('OAUTH_ALLOW_SIGNUP', 'true').trim().toLowerCase();
  return raw !== 'false' && raw !== '0' && raw !== 'no';
};

const assignDefaultOAuthGroup = async (userId: number): Promise<void> => {
  const configured = getEnvOptional('OAUTH_DEFAULT_GROUP', '').trim();
  if (configured === '') return;
  const repo = getRepo();
  const numericId = /^\d+$/.test(configured) ? Number(configured) : null;
  const group = numericId !== null && numericId >= 1
    ? await repo.groups.getById(numericId)
    : await repo.groups.findByName(configured);
  if (group?.deletedAt === null) {
    await repo.groups.replaceUserGroups(userId, [group.id]);
  }
};

type OAuthUserResolution =
  | { readonly ok: true; readonly user: User }
  | { readonly ok: false; readonly status: 403 | 409; readonly error: string };

const resolveOAuthUser = async (provider: OAuthProvider, profile: OAuthProviderProfile): Promise<OAuthUserResolution> => {
  const repo = getRepo();
  const existing = await repo.oauthIdentities.findByProviderUserId(provider.id, profile.providerUserId);
  if (existing) {
    const user = await repo.users.getById(existing.userId);
    if (!user) return { ok: false, status: 403, error: 'This account has been deleted.' };
    if (user.enabled === false) return { ok: false, status: 403, error: 'This account has been disabled.' };
    return { ok: true, user };
  }

  if (!isOAuthSignupAllowed()) {
    return { ok: false, status: 403, error: 'New account registration via OAuth is disabled.' };
  }

  const createdAt = new Date().toISOString();
  const username = await allocateOAuthUsername(provider, profile);
  const user = await repo.users.createNewUser({
    username,
    passwordHash: null,
    isAdmin: false,
    createdAt,
    deletedAt: null,
  });
  try {
    await repo.oauthIdentities.link({
      userId: user.id,
      provider: provider.id,
      providerUserId: profile.providerUserId,
      createdAt,
    });
  } catch (error) {
    // Concurrent first logins can race on the unique provider identity. Keep
    // the winning account and drop the account this request just created.
    const raced = await repo.oauthIdentities.findByProviderUserId(provider.id, profile.providerUserId);
    if (raced !== null) {
      await repo.users.softDelete(user.id);
      const winner = await repo.users.getById(raced.userId);
      if (winner) {
        if (winner.enabled === false) return { ok: false, status: 403, error: 'This account has been disabled.' };
        return { ok: true, user: winner };
      }
    }
    throw error;
  }
  await assignDefaultOAuthGroup(user.id);
  return { ok: true, user };
};

export const listOAuthProviders = (c: Context) => c.json({ providers: listConfiguredOAuthProviders() });

export const startOAuth = async (c: Context) => {
  const providerId = c.req.param('provider') ?? '';
  const provider = getOAuthProvider(providerId);
  if (!provider) return c.json({ error: 'Unknown OAuth provider' }, 404);
  if (!provider.enabled) return c.json({ error: `${provider.name} sign-in is not configured` }, 404);

  const repo = getRepo();
  const now = new Date();
  const createdAt = now.toISOString();
  const expiresAt = new Date(now.getTime() + OAUTH_STATE_TTL_MS).toISOString();
  const redirectUri = oauthRedirectUri(provider, oauthSiteOrigin(c.req.url));
  const state = encodeBase64url(crypto.getRandomValues(new Uint8Array(32)));
  await repo.oauthStates.deleteExpired(createdAt);
  await repo.oauthStates.create({ state, provider: provider.id, redirectUri, expiresAt, createdAt });
  return c.redirect(provider.buildAuthorizeUrl({ state, redirectUri }), 302);
};

export const oauthCallback = async (c: CtxWithQuery<typeof oauthCallbackQuerySchema, '/api/oauth/:provider'>) => {
  const providerId = c.req.param('provider');
  const provider = getOAuthProvider(providerId);
  if (!provider) return c.json({ error: 'Unknown OAuth provider' }, 404);
  if (!provider.enabled) return c.json({ error: `${provider.name} sign-in is not configured` }, 404);

  // An OAuth app whose registered callback points at /api/oauth/<provider>
  // lands here as a browser navigation. Forward the callback to the SPA route
  // so the code/state exchange happens over the same JSON endpoint the SPA
  // uses, regardless of which callback path the app registration carries.
  if ((c.req.header('accept') ?? '').toLowerCase().includes('text/html')) {
    const target = new URL(`/oauth/${provider.id}`, oauthSiteOrigin(c.req.url));
    for (const key of ['code', 'state', 'error', 'error_description']) {
      const value = c.req.query(key);
      if (value !== undefined) target.searchParams.set(key, value);
    }
    return c.redirect(target.toString(), 302);
  }

  const providerError = c.req.query('error') ?? '';
  if (providerError !== '') {
    const errorDescription = c.req.query('error_description') ?? '';
    return c.json({ error: errorDescription !== '' ? errorDescription : providerError }, 400);
  }
  const code = c.req.query('code') ?? '';
  const state = c.req.query('state') ?? '';
  if (code === '' || state === '') return c.json({ error: 'Missing OAuth code or state' }, 400);

  const repo = getRepo();
  const stateRow = await repo.oauthStates.consume(state, provider.id, new Date().toISOString());
  if (!stateRow) return c.json({ error: 'OAuth state is invalid or has expired' }, 400);

  let accessToken: string;
  let profile: OAuthProviderProfile;
  try {
    accessToken = await provider.exchangeCode({ code, redirectUri: stateRow.redirectUri });
    profile = await provider.fetchProfile(accessToken);
  } catch (error) {
    return c.json({ error: error instanceof Error ? error.message : String(error) }, 502);
  }

  const resolved = await resolveOAuthUser(provider, profile);
  if (!resolved.ok) return c.json({ error: resolved.error }, resolved.status);
  return c.json(await completeLoginResponse(resolved.user));
};
