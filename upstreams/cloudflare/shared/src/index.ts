// Cloudflare Workers AI account IDs become a single path segment under
// `/client/v4/accounts/{accountId}/ai`, so only URL-safe segment characters
// are admitted.
export const CLOUDFLARE_ACCOUNT_ID_PATTERN = /^[A-Za-z0-9_-]+$/;

export const isCloudflareAccountId = (value: string): boolean =>
  CLOUDFLARE_ACCOUNT_ID_PATTERN.test(value);

export const cloudflareAiBaseUrl = (accountId: string): string =>
  `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai`;

export const cloudflareAiUrl = (accountId: string, path: string): string =>
  `${cloudflareAiBaseUrl(accountId)}${path.startsWith('/') ? path : `/${path}`}`;
