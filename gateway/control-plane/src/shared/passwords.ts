import { argon2idAsync } from '@noble/hashes/argon2.js';
import { compare as compareBcrypt } from 'bcryptjs';

import { decodeForgivingBase64, encodeBase64 } from '@floway-dev/json-shared';
import { timingSafeEqual } from '@floway-dev/platform';

// Cloudflare Workers' Web Crypto refuses PBKDF2 with iterations above 100k as a
// CPU-time DoS guard ("Pbkdf2 failed: iteration counts above 100000 are not
// supported"). 100k is below OWASP's current 600k recommendation for
// PBKDF2-SHA256 but is the runtime ceiling we have.
const ITERATIONS = 100_000;
const SALT_BYTES = 16;
const HASH_BITS = 256;
export const PASSWORD_HASH_SCHEME = 'pbkdf2-sha256';

const utf8 = new TextEncoder();

const deriveBits = async (plaintext: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> => {
  const key = await crypto.subtle.importKey('raw', utf8.encode(plaintext), 'PBKDF2', false, ['deriveBits']);
  // crypto.subtle rejects Uint8Array views over SharedArrayBuffer; copy into a fresh ArrayBuffer.
  const saltBuffer = new Uint8Array(salt).buffer;
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: saltBuffer, iterations }, key, HASH_BITS);
  return new Uint8Array(bits);
};

export const hashPassword = async (plaintext: string): Promise<string> => {
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const bits = await deriveBits(plaintext, salt, ITERATIONS);
  return `${PASSWORD_HASH_SCHEME}$${ITERATIONS}$${encodeBase64(salt)}$${encodeBase64(bits)}`;
};

export const isLegacyPasswordHash = (encoded: string): boolean =>
  encoded.startsWith('$2a$') || encoded.startsWith('$2b$') || encoded.startsWith('$2y$') || encoded.startsWith('$argon2id$');

const decodeBase64Any = (value: string): Uint8Array => {
  const standard = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = standard + '='.repeat((4 - (standard.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
};

const verifyArgon2id = async (plaintext: string, encoded: string): Promise<boolean> => {
  const parts = encoded.split('$');
  if (parts.length !== 6 || parts[1] !== 'argon2id') return false;
  const params = new Map<string, number>();
  for (const pair of parts[3]!.split(',')) {
    const [key, raw] = pair.split('=');
    if (!key || raw === undefined) return false;
    const value = Number(raw);
    if (!Number.isInteger(value) || value < 0) return false;
    params.set(key, value);
  }
  const t = params.get('t');
  const m = params.get('m');
  const p = params.get('p');
  if (t === undefined || m === undefined || p === undefined || t < 1 || m < 1 || p < 1 || m > 4 * 1024 * 1024 || p > 64) return false;
  let salt: Uint8Array;
  let expected: Uint8Array;
  try {
    salt = decodeBase64Any(parts[4]!);
    expected = decodeBase64Any(parts[5]!);
  } catch {
    return false;
  }
  if (salt.length < 8 || expected.length < 16 || expected.length > 128) return false;
  const version = parts[2] === 'v=19' ? 0x13 : parts[2] === 'v=16' ? 0x10 : null;
  if (version === null) return false;
  const actual = await argon2idAsync(utf8.encode(plaintext), salt, { t, m, p, version, dkLen: expected.length });
  return timingSafeEqual(actual, expected);
};

// Returns false on any structural failure of the encoded string. The caller
// presents the same response either way; surfacing the parse error would only
// help an attacker distinguish "no such user" from "stored hash corrupted".
export const verifyPassword = async (plaintext: string, encoded: string): Promise<boolean> => {
  if (encoded.startsWith('$2a$') || encoded.startsWith('$2b$') || encoded.startsWith('$2y$')) {
    try {
      return await compareBcrypt(plaintext, encoded);
    } catch {
      return false;
    }
  }
  if (encoded.startsWith('$argon2id$')) return await verifyArgon2id(plaintext, encoded);
  const parts = encoded.split('$');
  if (parts.length !== 4 || parts[0] !== PASSWORD_HASH_SCHEME) return false;
  const iters = Number(parts[1]);
  if (!Number.isFinite(iters) || iters < 1000 || iters > 10_000_000) return false;
  let salt: Uint8Array;
  let expected: Uint8Array;
  try {
    salt = decodeForgivingBase64(parts[2]);
    expected = decodeForgivingBase64(parts[3]);
  } catch {
    return false;
  }
  if (expected.length !== HASH_BITS / 8) return false;
  const actual = await deriveBits(plaintext, salt, iters);
  return timingSafeEqual(actual, expected);
};

// Stable dummy hash used to flatten the login timing oracle: the no-user /
// no-passwordHash branches of /auth/login burn the same PBKDF2 work as a real
// verify, so request latency cannot distinguish "user exists" from "user does
// not exist".
let dummyHash: Promise<string> | null = null;
export const dummyPasswordHash = (): Promise<string> => {
  dummyHash ??= hashPassword('');
  return dummyHash;
};
