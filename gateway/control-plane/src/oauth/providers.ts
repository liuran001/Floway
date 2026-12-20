// OAuth providers for dashboard sign-in (GitHub and LinuxDO).
//
// Provider credentials live in deployment environment variables, matching
// ADMIN_KEY: backups never carry OAuth secrets and nothing is persisted in the
// repository. Endpoint overrides exist for tests and self-hosted proxies.

import { encodeBase64 } from '@floway-dev/json-shared';
import { getEnvOptional } from '@floway-dev/platform';

export const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
const OAUTH_HTTP_TIMEOUT_MS = 15_000;

export type OAuthProviderId = 'github' | 'linuxdo';

export interface OAuthProviderProfile {
  readonly providerUserId: string;
  readonly username: string;
  readonly displayName: string;
}

export interface OAuthProvider {
  readonly id: OAuthProviderId;
  readonly name: string;
  readonly enabled: boolean;
  readonly redirectUriOverride: string;
  buildAuthorizeUrl(input: { readonly state: string; readonly redirectUri: string }): string;
  exchangeCode(input: { readonly code: string; readonly redirectUri: string }): Promise<string>;
  fetchProfile(accessToken: string): Promise<OAuthProviderProfile>;
}

const readEnv = (name: string): string => getEnvOptional(name, '').trim();

const asRecord = (value: unknown, label: string): Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${label} returned an invalid payload`);
  }
  return value as Record<string, unknown>;
};

const readOptionalString = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

const readProviderUserId = (value: unknown): string => {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'string' && value.trim() !== '') return value.trim();
  throw new Error('OAuth provider did not return a user id');
};

const errorMessageFromBody = (value: unknown): string => {
  if (typeof value !== 'object' || value === null) return '';
  const record = value as Record<string, unknown>;
  const code = readOptionalString(record.error);
  const description = readOptionalString(record.error_description) || readOptionalString(record.message);
  if (code !== '' && description !== '' && code !== description) return `${code}: ${description}`;
  if (code !== '') return code;
  if (description !== '') return description;
  for (const key of ['error', 'message']) {
    const nested = errorMessageFromBody(record[key]);
    if (nested !== '') return nested;
  }
  return '';
};

const requestJson = async (label: string, url: string, init: RequestInit): Promise<unknown> => {
  let response: Response;
  try {
    response = await fetch(url, { ...init, signal: AbortSignal.timeout(OAUTH_HTTP_TIMEOUT_MS) });
  } catch (error) {
    throw new Error(`${label} request failed: ${error instanceof Error ? error.message : String(error)}`);
  }
  const text = await response.text();
  let body: unknown = null;
  if (text !== '') {
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
  }
  if (!response.ok) {
    const message = errorMessageFromBody(body);
    throw new Error(`${label} failed (HTTP ${response.status})${message === '' ? '' : `: ${message}`}`);
  }
  if (body === null) throw new Error(`${label} returned a non-JSON response`);
  return body;
};

const readAccessToken = (label: string, body: unknown): string => {
  const record = asRecord(body, label);
  const accessToken = readOptionalString(record.access_token);
  if (accessToken !== '') return accessToken;
  const message = errorMessageFromBody(record);
  throw new Error(`${label} failed${message === '' ? '' : `: ${message}`}`);
};

const githubProvider = (): OAuthProvider => {
  const clientId = readEnv('GITHUB_OAUTH_CLIENT_ID');
  const clientSecret = readEnv('GITHUB_OAUTH_CLIENT_SECRET');
  const authorizeUrl = readEnv('GITHUB_OAUTH_AUTHORIZE_URL') || 'https://github.com/login/oauth/authorize';
  const tokenUrl = readEnv('GITHUB_OAUTH_TOKEN_URL') || 'https://github.com/login/oauth/access_token';
  const userUrl = readEnv('GITHUB_OAUTH_USER_URL') || 'https://api.github.com/user';
  const redirectUriOverride = readEnv('GITHUB_OAUTH_REDIRECT_URI');

  return {
    id: 'github',
    name: 'GitHub',
    enabled: clientId !== '' && clientSecret !== '',
    redirectUriOverride,
    buildAuthorizeUrl({ state }) {
      const url = new URL(authorizeUrl);
      url.searchParams.set('client_id', clientId);
      url.searchParams.set('state', state);
      url.searchParams.set('scope', 'user:email');
      // GitHub uses the callback URL registered on the OAuth app unless an
      // explicit redirect URI override is configured.
      if (redirectUriOverride !== '') url.searchParams.set('redirect_uri', redirectUriOverride);
      return url.toString();
    },
    async exchangeCode({ code, redirectUri }) {
      const body = await requestJson('GitHub token exchange', tokenUrl, {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          'user-agent': 'Floway',
        },
        body: JSON.stringify({
          client_id: clientId,
          client_secret: clientSecret,
          code,
          ...(redirectUriOverride !== '' ? { redirect_uri: redirectUri } : {}),
        }),
      });
      return readAccessToken('GitHub token exchange', body);
    },
    async fetchProfile(accessToken) {
      const body = await requestJson('GitHub user request', userUrl, {
        headers: {
          accept: 'application/vnd.github+json',
          authorization: `Bearer ${accessToken}`,
          'user-agent': 'Floway',
        },
      });
      const record = asRecord(body, 'GitHub user request');
      const username = readOptionalString(record.login);
      return {
        providerUserId: readProviderUserId(record.id),
        username,
        displayName: readOptionalString(record.name) || username,
      };
    },
  };
};

const linuxdoProvider = (): OAuthProvider => {
  const clientId = readEnv('LINUXDO_OAUTH_CLIENT_ID');
  const clientSecret = readEnv('LINUXDO_OAUTH_CLIENT_SECRET');
  const authorizeUrl = readEnv('LINUXDO_OAUTH_AUTHORIZE_URL') || 'https://connect.linux.do/oauth2/authorize';
  const tokenUrl = readEnv('LINUXDO_OAUTH_TOKEN_URL') || 'https://connect.linux.do/oauth2/token';
  const userUrl = readEnv('LINUXDO_OAUTH_USER_URL') || 'https://connect.linux.do/api/user';
  const redirectUriOverride = readEnv('LINUXDO_OAUTH_REDIRECT_URI');
  const resolveRedirectUri = (redirectUri: string): string => (redirectUriOverride !== '' ? redirectUriOverride : redirectUri);

  return {
    id: 'linuxdo',
    name: 'LinuxDO',
    enabled: clientId !== '' && clientSecret !== '',
    redirectUriOverride,
    buildAuthorizeUrl({ state, redirectUri }) {
      const url = new URL(authorizeUrl);
      url.searchParams.set('response_type', 'code');
      url.searchParams.set('client_id', clientId);
      url.searchParams.set('state', state);
      url.searchParams.set('redirect_uri', resolveRedirectUri(redirectUri));
      return url.toString();
    },
    async exchangeCode({ code, redirectUri }) {
      const credentials = encodeBase64(new TextEncoder().encode(`${clientId}:${clientSecret}`));
      const body = await requestJson('LinuxDO token exchange', tokenUrl, {
        method: 'POST',
        headers: {
          accept: 'application/json',
          authorization: `Basic ${credentials}`,
          'content-type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          redirect_uri: resolveRedirectUri(redirectUri),
        }).toString(),
      });
      return readAccessToken('LinuxDO token exchange', body);
    },
    async fetchProfile(accessToken) {
      const body = await requestJson('LinuxDO user request', userUrl, {
        headers: {
          accept: 'application/json',
          authorization: `Bearer ${accessToken}`,
        },
      });
      const record = asRecord(body, 'LinuxDO user request');
      const username = readOptionalString(record.username);
      return {
        providerUserId: readProviderUserId(record.id),
        username,
        displayName: readOptionalString(record.name) || username,
      };
    },
  };
};

export const getOAuthProvider = (id: string): OAuthProvider | null => {
  switch (id) {
  case 'github': return githubProvider();
  case 'linuxdo': return linuxdoProvider();
  default: return null;
  }
};

export const listConfiguredOAuthProviders = (): Array<{ id: OAuthProviderId; name: string }> =>
  [githubProvider(), linuxdoProvider()]
    .filter(provider => provider.enabled)
    .map(({ id, name }) => ({ id, name }));

export const oauthSiteOrigin = (requestUrl: string): string => {
  const configured = readEnv('OAUTH_SITE_URL');
  return configured === '' ? new URL(requestUrl).origin : configured.replace(/\/+$/, '');
};

export const oauthRedirectUri = (provider: OAuthProvider, origin: string): string =>
  provider.redirectUriOverride !== '' ? provider.redirectUriOverride : `${origin}/oauth/${provider.id}`;
