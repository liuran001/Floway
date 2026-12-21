import type { Context } from 'hono';

import { getRuntimeKind } from '@floway-dev/platform';

const MAX_CLIENT_IP_LENGTH = 128;

const normalizeIp = (raw: string | null | undefined): string | null => {
  if (raw === null || raw === undefined) return null;
  let value = raw.trim();
  if (value.length === 0) return null;
  // Strip IPv4-mapped IPv6 prefix (`::ffff:192.0.2.1` -> `192.0.2.1`).
  if (value.toLowerCase().startsWith('::ffff:')) {
    value = value.slice('::ffff:'.length);
  }
  return value.length > MAX_CLIENT_IP_LENGTH ? value.slice(0, MAX_CLIENT_IP_LENGTH) : value;
};

const firstForwardedFor = (header: string | null): string | null => {
  if (header === null) return null;
  const comma = header.indexOf(',');
  return normalizeIp(comma === -1 ? header : header.slice(0, comma));
};

// Resolves the caller's IP address across runtimes:
//   - Cloudflare Workers: authoritative `cf-connecting-ip` header.
//   - Node: reverse-proxy headers (`cf-connecting-ip`, `x-forwarded-for`,
//     `x-real-ip`) with fallback to `@hono/node-server`'s socket remoteAddress.
export const getClientIp = (c: Context): string | null => {
  const headers = c.req.raw.headers;
  if (getRuntimeKind() === 'cloudflare') {
    return normalizeIp(headers.get('cf-connecting-ip'));
  }
  const fromHeaders =
    normalizeIp(headers.get('cf-connecting-ip'))
    ?? firstForwardedFor(headers.get('x-forwarded-for'))
    ?? normalizeIp(headers.get('x-real-ip'));
  if (fromHeaders !== null) return fromHeaders;
  const env = c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined;
  return normalizeIp(env?.incoming?.socket?.remoteAddress);
};
