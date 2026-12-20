import { compare as compareBcrypt } from 'bcryptjs';

import { timingSafeEqual } from '@floway-dev/platform';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const utf8 = new TextEncoder();

export const base32Encode = (bytes: Uint8Array): string => {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return output;
};

export const base32Decode = (encoded: string): Uint8Array | null => {
  const clean = encoded.toUpperCase().replace(/=+$/, '').replace(/\s+/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of clean) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index < 0) return null;
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return new Uint8Array(bytes);
};

export const generateTotpSecret = (): string => {
  const bytes = crypto.getRandomValues(new Uint8Array(20));
  return base32Encode(bytes);
};

export const totpAuthUrl = (issuer: string, accountName: string, secret: string): string => {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(accountName)}`;
  const params = new URLSearchParams({
    secret,
    issuer,
    algorithm: 'SHA1',
    digits: '6',
    period: '30',
  });
  return `otpauth://totp/${label}?${params.toString()}`;
};

const hmacSha1 = async (key: Uint8Array, message: Uint8Array): Promise<Uint8Array> => {
  const imported = await crypto.subtle.importKey('raw', new Uint8Array(key).buffer, { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const signature = await crypto.subtle.sign('HMAC', imported, new Uint8Array(message).buffer);
  return new Uint8Array(signature);
};

const counterBytes = (counter: number): Uint8Array => {
  const bytes = new Uint8Array(8);
  let value = counter;
  for (let i = 7; i >= 0; i--) {
    bytes[i] = value & 0xff;
    value = Math.floor(value / 256);
  }
  return bytes;
};

export const generateTotpCode = async (secret: string, step: number): Promise<string | null> => {
  const key = base32Decode(secret);
  if (!key) return null;
  const digest = await hmacSha1(key, counterBytes(step));
  const offset = digest[digest.length - 1]! & 0x0f;
  const binary = ((digest[offset]! & 0x7f) << 24)
    | ((digest[offset + 1]! & 0xff) << 16)
    | ((digest[offset + 2]! & 0xff) << 8)
    | (digest[offset + 3]! & 0xff);
  return String(binary % 1_000_000).padStart(6, '0');
};

export interface TotpVerification {
  readonly step: number;
}

export const verifyTotpCode = async (
  secret: string,
  code: string,
  nowMs: number = Date.now(),
  window = 1,
): Promise<TotpVerification | null> => {
  const normalized = code.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(normalized)) return null;
  const currentStep = Math.floor(nowMs / 30_000);
  for (let delta = -window; delta <= window; delta++) {
    const step = currentStep + delta;
    if (step < 0) continue;
    const expected = await generateTotpCode(secret, step);
    if (!expected) return null;
    if (timingSafeEqual(utf8.encode(normalized), utf8.encode(expected))) return { step };
  }
  return null;
};

const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export const generateRecoveryCodes = (count = 8): string[] => {
  const codes: string[] = [];
  for (let i = 0; i < count; i++) {
    const bytes = crypto.getRandomValues(new Uint8Array(10));
    let code = '';
    for (const byte of bytes) code += RECOVERY_ALPHABET[byte % RECOVERY_ALPHABET.length];
    codes.push(`${code.slice(0, 5)}-${code.slice(5)}`);
  }
  return codes;
};

export const normalizeRecoveryCode = (code: string): string =>
  code.toUpperCase().replace(/[^A-Z0-9]/g, '');

export const hashRecoveryCode = async (code: string): Promise<string> => {
  const digest = await crypto.subtle.digest('SHA-256', utf8.encode(normalizeRecoveryCode(code)));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
};

export const verifyRecoveryCode = async (storedHash: string, code: string): Promise<boolean> => {
  if (storedHash.startsWith('$2a$') || storedHash.startsWith('$2b$') || storedHash.startsWith('$2y$')) {
    try {
      const trimmed = code.trim();
      const upper = trimmed.toUpperCase();
      const normalized = normalizeRecoveryCode(code);
      const candidates = new Set<string>([trimmed, upper, normalized]);
      // new-api hashes 8-character backup codes in `XXXX-XXXX` hyphenated form
      // and normalizes user input by inserting the hyphen before verifying.
      if (normalized.length === 8) candidates.add(`${normalized.slice(0, 4)}-${normalized.slice(4)}`);
      if (normalized.length === 10) candidates.add(`${normalized.slice(0, 5)}-${normalized.slice(5)}`);
      for (const candidate of candidates) {
        if (candidate !== '' && await compareBcrypt(candidate, storedHash)) return true;
      }
      return false;
    } catch {
      return false;
    }
  }
  return storedHash === await hashRecoveryCode(code);
};
