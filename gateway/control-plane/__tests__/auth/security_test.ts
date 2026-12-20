import { argon2id } from '@noble/hashes/argon2.js';
import { hashSync as hashBcryptSync } from 'bcryptjs';
import { describe, expect, test } from 'vitest';

import {
  generateTotpCode,
  hashRecoveryCode,
  verifyRecoveryCode,
  verifyTotpCode,
} from '../../src/auth/totp.ts';
import {
  hashPassword,
  isLegacyPasswordHash,
  PASSWORD_HASH_SCHEME,
  verifyPassword,
} from '../../src/shared/passwords.ts';
import { requestApp, setupAppTest } from '../test-utils/app.ts';
import { encodeBase64, encodeBase64url } from '@floway-dev/json-shared';
import { assertEquals } from '@floway-dev/test-utils';

const encodeArgon2idPhc = (password: string): string => {
  const salt = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);
  const derived = argon2id(new TextEncoder().encode(password), salt, { m: 19456, t: 2, p: 1, dkLen: 32 });
  const saltB64 = encodeBase64(salt).replace(/=+$/, '');
  const hashB64 = encodeBase64(derived).replace(/=+$/, '');
  return `$argon2id$v=19$m=19456,t=2,p=1$${saltB64}$${hashB64}`;
};

describe('password hashing and legacy verification', () => {
  test('verifies Floway PBKDF2, legacy bcrypt, and legacy argon2id hashes', async () => {
    const pbkdf2 = await hashPassword('CorrectHorse1!');
    expect(pbkdf2.startsWith(`${PASSWORD_HASH_SCHEME}$`)).toBe(true);
    assertEquals(isLegacyPasswordHash(pbkdf2), false);
    assertEquals(await verifyPassword('CorrectHorse1!', pbkdf2), true);
    assertEquals(await verifyPassword('wrong', pbkdf2), false);

    const bcryptHash = hashBcryptSync('LegacyBcrypt!2', 4);
    assertEquals(isLegacyPasswordHash(bcryptHash), true);
    assertEquals(await verifyPassword('LegacyBcrypt!2', bcryptHash), true);
    assertEquals(await verifyPassword('wrong', bcryptHash), false);

    const argonHash = encodeArgon2idPhc('LegacyArgon!3');
    assertEquals(isLegacyPasswordHash(argonHash), true);
    assertEquals(await verifyPassword('LegacyArgon!3', argonHash), true);
    assertEquals(await verifyPassword('wrong', argonHash), false);
    assertEquals(await verifyPassword('anything', '$argon2id$v=99$m=19456,t=2,p=1$bad$bad'), false);
  });
});

describe('legacy password coexistence, upgrade on password change, and ADMIN_KEY isolation', () => {
  test('legacy bcrypt user logs in directly without forced password change and switches to PBKDF2 on password change', async () => {
    const { repo } = await setupAppTest();
    const initialBcrypt = hashBcryptSync('OldPass123!', 4);
    await repo.users.save({
      id: 2,
      username: 'migrated',
      passwordHash: initialBcrypt,
      isAdmin: false,
      createdAt: '2026-01-01T00:00:00.000Z',
      deletedAt: null,
      // Even a stale DB flag never traps the user behind a forced password change.
      passwordChangeRequired: true,
    });

    const loginRes = await requestApp('/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'migrated', password: 'OldPass123!' }),
    });
    assertEquals(loginRes.status, 200);
    const loginBody = await loginRes.json() as { token: string; user: { passwordChangeRequired?: boolean } };
    assertEquals(loginBody.user.passwordChangeRequired, undefined);

    // Legacy hash coexists untouched on normal sign-in.
    const storedAfterLogin = (await repo.users.getById(2))!;
    assertEquals(storedAfterLogin.passwordHash, initialBcrypt);

    // Ordinary control-plane endpoints work immediately without forcing password change.
    const keysRes = await requestApp('/api/keys', { headers: { 'x-floway-session': loginBody.token } });
    assertEquals(keysRes.status, 200);

    const meRes = await requestApp('/auth/me', { headers: { 'x-floway-session': loginBody.token } });
    assertEquals(meRes.status, 200);
    assertEquals((await meRes.json() as { user: { passwordChangeRequired?: boolean } }).user.passwordChangeRequired, undefined);

    // Rejects wrong current password and setting the same password.
    const wrongRes = await requestApp('/api/users/me/password', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', 'x-floway-session': loginBody.token },
      body: JSON.stringify({ currentPassword: 'WrongPassword!', newPassword: 'NewStrongPass456!' }),
    });
    assertEquals(wrongRes.status, 400);

    const sameRes = await requestApp('/api/users/me/password', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', 'x-floway-session': loginBody.token },
      body: JSON.stringify({ currentPassword: 'OldPass123!', newPassword: 'OldPass123!' }),
    });
    assertEquals(sameRes.status, 400);

    // Changing to a distinct password migrates storage from legacy bcrypt to Floway PBKDF2.
    const changeRes = await requestApp('/api/users/me/password', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', 'x-floway-session': loginBody.token },
      body: JSON.stringify({ currentPassword: 'OldPass123!', newPassword: 'NewStrongPass456!' }),
    });
    assertEquals(changeRes.status, 200);

    const storedAfterChange = (await repo.users.getById(2))!;
    expect(storedAfterChange.passwordHash?.startsWith(`${PASSWORD_HASH_SCHEME}$`)).toBe(true);
    assertEquals(isLegacyPasswordHash(storedAfterChange.passwordHash!), false);
    assertEquals(storedAfterChange.passwordChangeRequired, false);

    // Old password no longer works; new PBKDF2 password logs in cleanly.
    const oldLoginRes = await requestApp('/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'migrated', password: 'OldPass123!' }),
    });
    assertEquals(oldLoginRes.status, 401);

    const newLoginRes = await requestApp('/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'migrated', password: 'NewStrongPass456!' }),
    });
    assertEquals(newLoginRes.status, 200);
  });

  test('legacy argon2id user logs in directly and upgrades to PBKDF2 when changing password', async () => {
    const { repo } = await setupAppTest();
    const initialArgon = encodeArgon2idPhc('ArgonOld!9');
    await repo.users.save({
      id: 2,
      username: 'argonuser',
      passwordHash: initialArgon,
      isAdmin: false,
      createdAt: '2026-01-01T00:00:00.000Z',
      deletedAt: null,
    });

    const loginRes = await requestApp('/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'argonuser', password: 'ArgonOld!9' }),
    });
    assertEquals(loginRes.status, 200);
    const { token } = await loginRes.json() as { token: string };
    assertEquals((await repo.users.getById(2))?.passwordHash, initialArgon);

    const changeRes = await requestApp('/api/users/me/password', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', 'x-floway-session': token },
      body: JSON.stringify({ currentPassword: 'ArgonOld!9', newPassword: 'ArgonNew!10' }),
    });
    assertEquals(changeRes.status, 200);
    const upgraded = (await repo.users.getById(2))!;
    expect(upgraded.passwordHash?.startsWith(`${PASSWORD_HASH_SCHEME}$`)).toBe(true);
    assertEquals(await verifyPassword('ArgonNew!10', upgraded.passwordHash!), true);
  });

  test('new users created via POST /api/users use Floway PBKDF2 storage format', async () => {
    const { adminKey, repo } = await setupAppTest();
    const createRes = await requestApp('/api/users', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-floway-admin-key': adminKey },
      body: JSON.stringify({ username: 'brandnew', password: 'FreshUser!1' }),
    });
    assertEquals(createRes.status, 201);
    const created = await repo.users.findByUsername('brandnew');
    expect(created?.passwordHash?.startsWith(`${PASSWORD_HASH_SCHEME}$`)).toBe(true);
    assertEquals(isLegacyPasswordHash(created!.passwordHash!), false);
  });

  test('ADMIN_KEY login bypasses 2FA and works with legacy admin hash', async () => {
    const { adminKey, repo } = await setupAppTest();
    const admin = (await repo.users.getById(1))!;
    const legacyAdminHash = hashBcryptSync('AdminLegacy!1', 4);
    await repo.users.save({
      ...admin,
      passwordHash: legacyAdminHash,
    });
    await repo.userTotp.save({
      userId: 1,
      secret: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP',
      confirmedAt: '2026-01-01T00:00:00.000Z',
      lastUsedStep: 0,
      createdAt: '2026-01-01T00:00:00.000Z',
    });

    const loginRes = await requestApp('/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: '', password: adminKey }),
    });
    assertEquals(loginRes.status, 200);
    const body = await loginRes.json() as { token: string; user: { id: number } };
    assertEquals(body.user.id, 1);

    const usersRes = await requestApp('/api/users', { headers: { 'x-floway-session': body.token } });
    assertEquals(usersRes.status, 200);
    assertEquals((await repo.users.getById(1))?.passwordHash, legacyAdminHash);
  });
});

describe('TOTP 2FA, retries, recovery codes, and passkeys', () => {
  test('supports setup, enable, login retries up to 5 attempts, replay protection, legacy bcrypt recovery codes, and password disable', async () => {
    const { repo } = await setupAppTest();
    await repo.users.save({
      id: 2,
      username: 'totpuser',
      passwordHash: await hashPassword('Pass!2345'),
      isAdmin: false,
      createdAt: '2026-01-01T00:00:00.000Z',
      deletedAt: null,
    });

    // Sign in and set up TOTP.
    const firstLogin = await requestApp('/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'totpuser', password: 'Pass!2345' }),
    });
    const session = (await firstLogin.json() as { token: string }).token;

    const setupRes = await requestApp('/api/users/me/totp/setup', {
      method: 'POST',
      headers: { 'x-floway-session': session },
    });
    assertEquals(setupRes.status, 200);
    const { secret, otpauthUrl } = await setupRes.json() as { secret: string; otpauthUrl: string };
    expect(otpauthUrl).toContain(`secret=${secret}`);

    const currentStep = Math.floor(Date.now() / 30_000);
    const enableCode = (await generateTotpCode(secret, currentStep))!;
    assertEquals((await verifyTotpCode(secret, enableCode))?.step, currentStep);

    const enableRes = await requestApp('/api/users/me/totp/enable', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-floway-session': session },
      body: JSON.stringify({ code: enableCode }),
    });
    assertEquals(enableRes.status, 200);
    const { recoveryCodes } = await enableRes.json() as { recoveryCodes: string[] };
    assertEquals(recoveryCodes.length, 8);

    // Login now demands 2FA.
    const secondLogin = await requestApp('/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'totpuser', password: 'Pass!2345' }),
    });
    assertEquals(secondLogin.status, 200);
    const challenge = await secondLogin.json() as { requiresTwoFactor: true; challengeToken: string };
    assertEquals(challenge.requiresTwoFactor, true);

    // Wrong 2FA code does NOT immediately destroy the challenge.
    const wrongAttempt = await requestApp('/auth/login/2fa', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ challengeToken: challenge.challengeToken, code: '000000' }),
    });
    assertEquals(wrongAttempt.status, 400);
    const wrongBody = await wrongAttempt.json() as { code: string; remainingAttempts: number };
    assertEquals(wrongBody.code, 'invalid_two_factor_code');
    assertEquals(wrongBody.remainingAttempts, 4);

    // Replaying the same step used to enable TOTP is rejected, while a recovery code succeeds on the same challenge!
    const replayAttempt = await requestApp('/auth/login/2fa', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ challengeToken: challenge.challengeToken, code: enableCode }),
    });
    assertEquals(replayAttempt.status, 400);

    const recoverySuccess = await requestApp('/auth/login/2fa', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ challengeToken: challenge.challengeToken, code: recoveryCodes[0]! }),
    });
    assertEquals(recoverySuccess.status, 200);
    const session2 = (await recoverySuccess.json() as { token: string }).token;

    // 5 consecutive wrong attempts exhaust and delete the challenge.
    const thirdLogin = await requestApp('/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'totpuser', password: 'Pass!2345' }),
    });
    const thirdChallenge = (await thirdLogin.json() as { challengeToken: string }).challengeToken;
    for (let i = 1; i <= 5; i++) {
      const attempt = await requestApp('/auth/login/2fa', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ challengeToken: thirdChallenge, code: '111111' }),
      });
      assertEquals(attempt.status, 400);
      const body = await attempt.json() as { code: string };
      assertEquals(body.code, i < 5 ? 'invalid_two_factor_code' : 'two_factor_challenge_expired');
    }

    // Legacy new-api bcrypt recovery codes (hashed as XXXX-XXXX) match with or without hyphen.
    const legacyBcryptCode = hashBcryptSync('ABCD-1234', 4);
    assertEquals(await verifyRecoveryCode(legacyBcryptCode, 'ABCD-1234'), true);
    assertEquals(await verifyRecoveryCode(legacyBcryptCode, 'abcd1234'), true);
    assertEquals(await verifyRecoveryCode(legacyBcryptCode, 'WXYZ-9999'), false);

    // SHA-256 Floway recovery codes match case- and hyphen-insensitively.
    const shaHash = await hashRecoveryCode('ABCDE-23456');
    assertEquals(await verifyRecoveryCode(shaHash, 'abcde23456'), true);

    // Disabling 2FA with password works.
    const disableRes = await requestApp('/api/users/me/totp/disable', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-floway-session': session2 },
      body: JSON.stringify({ password: 'Pass!2345' }),
    });
    assertEquals(disableRes.status, 200);
    assertEquals(await repo.userTotp.get(2), null);
  });

  test('passkey options include registered credentials and honor rpId', async () => {
    const { repo } = await setupAppTest();
    await repo.userPasskeys.create({
      userId: 1,
      credentialId: 'cred-id-1',
      publicKey: 'pQECAyYgASFY',
      counter: 0,
      transports: '["internal","hybrid"]',
      aaguid: null,
      name: 'MacBook',
      rpId: 'gateway.example.com',
      createdAt: '2026-01-01T00:00:00.000Z',
    });

    const res = await requestApp('/auth/passkey/options', {
      method: 'POST',
      headers: { 'content-type': 'application/json', host: 'gateway.example.com' },
      body: JSON.stringify({ username: 'admin' }),
    });
    assertEquals(res.status, 200);
    const body = await res.json() as {
      challengeKey: string;
      options: { rpId: string; allowCredentials?: Array<{ id: string }> };
    };
    expect(body.challengeKey).toMatch(/^[0-9a-f]{64}$/);
    assertEquals(body.options.rpId, 'gateway.example.com');
    assertEquals(body.options.allowCredentials?.map(c => c.id), ['cred-id-1']);
  });

  test('passkey verify enforces TOTP step-up when UV is false and issues session directly when UV is true', async () => {
    const { repo } = await setupAppTest();
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
    const decodeB64Url = (value: string): Uint8Array => {
      const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (value.length % 4)) % 4);
      return Uint8Array.from(atob(padded), ch => ch.charCodeAt(0));
    };
    const x = decodeB64Url(jwk.x!);
    const y = decodeB64Url(jwk.y!);
    // COSE EC2 P-256 public key CBOR: {1: 2, 3: -7, -1: 1, -2: x(32), -3: y(32)}
    const cosePublicKey = new Uint8Array(77);
    cosePublicKey.set([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20], 0);
    cosePublicKey.set(x, 10);
    cosePublicKey.set([0x22, 0x58, 0x20], 42);
    cosePublicKey.set(y, 45);

    const p1363ToDer = (raw: Uint8Array): Uint8Array => {
      const encodeInt = (bytes: Uint8Array): Uint8Array => {
        let i = 0;
        while (i < bytes.length - 1 && bytes[i] === 0) i++;
        const trimmed = bytes.slice(i);
        const prefixed = (trimmed[0]! & 0x80) !== 0 ? new Uint8Array([0, ...trimmed]) : trimmed;
        return new Uint8Array([0x02, prefixed.length, ...prefixed]);
      };
      const r = encodeInt(raw.slice(0, 32));
      const s = encodeInt(raw.slice(32, 64));
      return new Uint8Array([0x30, r.length + s.length, ...r, ...s]);
    };

    const user = (await repo.users.getById(2))!;
    const totpSecret = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
    await repo.userTotp.save({
      userId: 2,
      secret: totpSecret,
      confirmedAt: '2026-01-01T00:00:00.000Z',
      lastUsedStep: 0,
      createdAt: '2026-01-01T00:00:00.000Z',
    });
    const credentialId = encodeBase64url(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]));
    await repo.userPasskeys.create({
      userId: 2,
      credentialId,
      publicKey: encodeBase64url(cosePublicKey),
      counter: 0,
      transports: '["internal"]',
      aaguid: null,
      name: 'Test Key',
      rpId: 'gateway.example.com',
      createdAt: '2026-01-01T00:00:00.000Z',
    });

    const signAssertion = async (challenge: string, flags: number, counter: number) => {
      const clientDataBytes = new TextEncoder().encode(JSON.stringify({
        type: 'webauthn.get',
        challenge,
        origin: 'https://gateway.example.com',
        crossOrigin: false,
      }));
      const rpIdHash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('gateway.example.com')));
      const authData = new Uint8Array(37);
      authData.set(rpIdHash, 0);
      authData[32] = flags;
      new DataView(authData.buffer).setUint32(33, counter, false);
      const clientDataHash = new Uint8Array(await crypto.subtle.digest('SHA-256', clientDataBytes));
      const signedInput = new Uint8Array(authData.length + clientDataHash.length);
      signedInput.set(authData, 0);
      signedInput.set(clientDataHash, authData.length);
      const rawSig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, signedInput));
      return {
        id: credentialId,
        rawId: credentialId,
        type: 'public-key',
        response: {
          authenticatorData: encodeBase64url(authData),
          clientDataJSON: encodeBase64url(clientDataBytes),
          signature: encodeBase64url(p1363ToDer(rawSig)),
          userHandle: encodeBase64url(new TextEncoder().encode('2')),
        },
        clientExtensionResults: {},
      };
    };

    const headers = { 'content-type': 'application/json', host: 'gateway.example.com', 'x-forwarded-proto': 'https' };

    // 1. UP-only (flags=0x01, UV=false) on a TOTP-enabled account steps up to 2FA.
    const opt1 = await (await requestApp('/auth/passkey/options', {
      method: 'POST',
      headers,
      body: JSON.stringify({ username: user.username }),
    })).json() as { challengeKey: string; options: { challenge: string } };
    const verify1 = await requestApp('/auth/passkey/verify', {
      method: 'POST',
      headers,
      body: JSON.stringify({ challengeKey: opt1.challengeKey, response: await signAssertion(opt1.options.challenge, 0x01, 1) }),
    });
    assertEquals(verify1.status, 200);
    const body1 = await verify1.json() as { requiresTwoFactor?: true; challengeToken?: string };
    assertEquals(body1.requiresTwoFactor, true);
    expect(body1.challengeToken).toMatch(/^[0-9a-f]{64}$/);

    // 2. UP+UV (flags=0x05, UV=true) issues a session directly.
    const opt2 = await (await requestApp('/auth/passkey/options', {
      method: 'POST',
      headers,
      body: JSON.stringify({ username: user.username }),
    })).json() as { challengeKey: string; options: { challenge: string } };
    const verify2 = await requestApp('/auth/passkey/verify', {
      method: 'POST',
      headers,
      body: JSON.stringify({ challengeKey: opt2.challengeKey, response: await signAssertion(opt2.options.challenge, 0x05, 2) }),
    });
    assertEquals(verify2.status, 200);
    const body2 = await verify2.json() as { token: string; user: { id: number } };
    assertEquals(body2.user.id, 2);
    const keysRes = await requestApp('/api/keys', { headers: { 'x-floway-session': body2.token } });
    assertEquals(keysRes.status, 200);
  });
});
