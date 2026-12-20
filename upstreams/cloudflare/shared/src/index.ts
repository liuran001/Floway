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

// Cloudflare Workers AI model IDs are slash-delimited paths such as
// `@cf/openai/whisper`. Percent-encoding the whole string turns `/` into `%2F`,
// which Workers AI rejects with HTTP 400 (code 7000: No route for that URI).
// Encode each segment while preserving `/` separators and `@` (valid pchar in
// RFC 3986), and reject dot-segment traversal.
export const cloudflareRunModelPath = (modelId: string): string => {
  const segments = modelId.split('/').filter(segment => segment.length > 0);
  if (segments.length === 0 || segments.some(segment => segment === '.' || segment === '..')) {
    throw new Error(`Invalid Cloudflare Workers AI model id: ${modelId}`);
  }
  return `/run/${segments.map(segment => encodeURIComponent(segment).replace(/%40/g, '@')).join('/')}`;
};
