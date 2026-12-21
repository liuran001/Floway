import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';

import type {
  passkeyAuthOptionsBody,
  passkeyAuthVerifyBody,
  passkeyRegisterVerifyBody,
  totpDisableBody,
  totpEnableBody,
} from '../schemas.ts';
import { verifyPassword } from '../shared/passwords.ts';
import { completeLoginResponse } from './session.ts';
import {
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  totpAuthUrl,
  verifyRecoveryCode,
  verifyTotpCode,
} from './totp.ts';
import { getRepo, type User } from '@floway-dev/gateway-repo';
import {
  sessionIdFromContext,
  userFromContext,
  type AuthedContext,
  type CtxWithJson,
} from '@floway-dev/gateway-runtime';
import { getEnvOptional } from '@floway-dev/platform';

const randomToken = (): string => {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
};

const bytesToBase64Url = (bytes: Uint8Array): string => {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

const base64UrlToBytes = (value: string): Uint8Array => {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (value.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
};

const parseTransports = (raw: string | null): string[] | undefined => {
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : undefined;
  } catch {
    return undefined;
  }
};

interface WebAuthnRequestContext {
  req: { url: string; header(name: string): string | undefined };
}

const webauthnConfig = (c: WebAuthnRequestContext) => {
  const url = new URL(c.req.url);
  const host = c.req.header('x-forwarded-host') ?? c.req.header('host') ?? url.host;
  const hostname = host.split(':')[0] ?? url.hostname;
  const proto = c.req.header('x-forwarded-proto') ?? url.protocol.replace(':', '');
  const rpName = getEnvOptional('WEBAUTHN_RP_NAME', 'Floway');
  const rpID = getEnvOptional('WEBAUTHN_RP_ID', '') || hostname;
  const origin = getEnvOptional('WEBAUTHN_ORIGIN', '') || `${proto}://${host}`;
  return { rpName, rpID, origin };
};

const requireSession = (c: AuthedContext): boolean => sessionIdFromContext(c) !== undefined;

const passkeyMetadata = (passkey: { id: number; name: string; createdAt: string; lastUsedAt: string | null; aaguid: string | null }) => ({
  id: passkey.id,
  name: passkey.name,
  createdAt: passkey.createdAt,
  lastUsedAt: passkey.lastUsedAt,
  aaguid: passkey.aaguid,
});

export const getOwnSecurity = async (c: AuthedContext) => {
  if (!requireSession(c)) return c.json({ error: 'This action requires a signed-in dashboard session.' }, 401);
  const user = userFromContext(c);
  const repo = getRepo();
  const [totp, recoveryCodes, passkeys] = await Promise.all([
    repo.userTotp.get(user.id),
    repo.userRecoveryCodes.listByUserId(user.id),
    repo.userPasskeys.listByUserId(user.id),
  ]);
  return c.json({
    totpEnabled: totp?.confirmedAt !== null && totp?.confirmedAt !== undefined,
    recoveryCodesRemaining: recoveryCodes.filter(code => code.usedAt === null).length,
    passkeys: passkeys.map(passkeyMetadata),
  });
};

export const totpSetup = async (c: AuthedContext) => {
  if (!requireSession(c)) return c.json({ error: 'This action requires a signed-in dashboard session.' }, 401);
  const user = userFromContext(c);
  const repo = getRepo();
  const existing = await repo.userTotp.get(user.id);
  if (existing?.confirmedAt) return c.json({ error: 'Two-factor authentication is already enabled.' }, 409);
  const secret = generateTotpSecret();
  const now = new Date().toISOString();
  await repo.userTotp.save({
    userId: user.id,
    secret,
    confirmedAt: null,
    lastUsedStep: 0,
    createdAt: now,
  });
  return c.json({ secret, otpauthUrl: totpAuthUrl('Floway', user.username, secret) });
};

export const totpEnable = async (c: CtxWithJson<typeof totpEnableBody>) => {
  if (!requireSession(c)) return c.json({ error: 'This action requires a signed-in dashboard session.' }, 401);
  const user = userFromContext(c);
  const repo = getRepo();
  const totp = await repo.userTotp.get(user.id);
  if (!totp) return c.json({ error: 'Start two-factor setup first.' }, 400);
  if (totp.confirmedAt) return c.json({ error: 'Two-factor authentication is already enabled.' }, 409);
  const verified = await verifyTotpCode(totp.secret, c.req.valid('json').code);
  if (!verified) return c.json({ error: 'Invalid authenticator code.' }, 400);
  const now = new Date().toISOString();
  const recoveryCodes = generateRecoveryCodes();
  const hashes = await Promise.all(recoveryCodes.map(hashRecoveryCode));
  await repo.userRecoveryCodes.replaceForUser(user.id, hashes, now);
  await repo.userTotp.save({ ...totp, confirmedAt: now, lastUsedStep: verified.step });
  return c.json({ recoveryCodes });
};

export const totpDisable = async (c: CtxWithJson<typeof totpDisableBody>) => {
  if (!requireSession(c)) return c.json({ error: 'This action requires a signed-in dashboard session.' }, 401);
  const user = userFromContext(c);
  const repo = getRepo();
  const totp = await repo.userTotp.get(user.id);
  if (!totp?.confirmedAt) return c.json({ error: 'Two-factor authentication is not enabled.' }, 400);
  const body = c.req.valid('json');
  const now = new Date();
  let verified = false;
  if (body.password !== undefined) {
    if (user.passwordHash && await verifyPassword(body.password, user.passwordHash)) verified = true;
  } else if (body.code !== undefined) {
    if (/^\d{6}$/.test(body.code.trim())) {
      const result = await verifyTotpCode(totp.secret, body.code, now.getTime());
      if (result && result.step > totp.lastUsedStep) verified = true;
    } else {
      const codes = await repo.userRecoveryCodes.listByUserId(user.id);
      for (const item of codes) {
        if (item.usedAt === null && await verifyRecoveryCode(item.codeHash, body.code)) {
          verified = true;
          break;
        }
      }
    }
  }
  if (!verified) return c.json({ error: 'Invalid password or two-factor code.' }, 400);
  await repo.userTotp.delete(user.id);
  await repo.userRecoveryCodes.deleteByUserId(user.id);
  return c.json({ ok: true });
};

export const passkeyRegisterOptions = async (c: AuthedContext) => {
  if (!requireSession(c)) return c.json({ error: 'This action requires a signed-in dashboard session.' }, 401);
  const user = userFromContext(c);
  const repo = getRepo();
  const config = webauthnConfig(c);
  const existing = await repo.userPasskeys.listByUserId(user.id);
  const options = await generateRegistrationOptions({
    rpName: config.rpName,
    rpID: config.rpID,
    userName: user.username,
    userID: new TextEncoder().encode(String(user.id)),
    userDisplayName: user.username,
    attestationType: 'none',
    excludeCredentials: existing.map(passkey => {
      const transports = parseTransports(passkey.transports);
      return transports
        ? { id: passkey.credentialId, transports }
        : { id: passkey.credentialId };
    }),
    authenticatorSelection: { residentKey: 'preferred', userVerification: 'preferred' },
  });
  const challengeKey = randomToken();
  const now = new Date();
  await repo.authChallenges.create({
    challengeKey,
    kind: 'passkey-register',
    userId: user.id,
    payload: JSON.stringify({ challenge: options.challenge }),
    expiresAt: new Date(now.getTime() + 5 * 60_000).toISOString(),
    createdAt: now.toISOString(),
    attempts: 0,
  });
  return c.json({ options, challengeKey });
};

export const passkeyRegisterVerify = async (c: CtxWithJson<typeof passkeyRegisterVerifyBody>) => {
  if (!requireSession(c)) return c.json({ error: 'This action requires a signed-in dashboard session.' }, 401);
  const user = userFromContext(c);
  const repo = getRepo();
  const body = c.req.valid('json');
  const now = new Date();
  const challenge = await repo.authChallenges.get(body.challengeKey, 'passkey-register', now.toISOString());
  if (!challenge || challenge.userId !== user.id) {
    return c.json({ error: 'Passkey registration challenge expired; try again.' }, 400);
  }
  const config = webauthnConfig(c);
  try {
    const payload = JSON.parse(challenge.payload) as { challenge?: string };
    if (!payload.challenge) throw new Error('missing challenge');
    const verification = await verifyRegistrationResponse({
      response: body.response as RegistrationResponseJSON,
      expectedChallenge: payload.challenge,
      expectedOrigin: config.origin,
      expectedRPID: config.rpID,
      requireUserVerification: false,
    });
    await repo.authChallenges.delete(body.challengeKey);
    if (!verification.verified) return c.json({ error: 'Passkey registration could not be verified.' }, 400);
    const { credential, aaguid } = verification.registrationInfo;
    const passkey = await repo.userPasskeys.create({
      userId: user.id,
      credentialId: credential.id,
      publicKey: bytesToBase64Url(credential.publicKey),
      counter: credential.counter,
      transports: credential.transports ? JSON.stringify(credential.transports) : null,
      aaguid: aaguid ?? null,
      name: body.name ?? 'Passkey',
      rpId: config.rpID,
      createdAt: now.toISOString(),
    });
    return c.json({ passkey: passkeyMetadata(passkey) }, 201);
  } catch (error) {
    await repo.authChallenges.delete(body.challengeKey);
    return c.json({ error: error instanceof Error ? error.message : 'Passkey registration failed.' }, 400);
  }
};

export const listOwnPasskeys = async (c: AuthedContext) => {
  if (!requireSession(c)) return c.json({ error: 'This action requires a signed-in dashboard session.' }, 401);
  const user = userFromContext(c);
  const passkeys = await getRepo().userPasskeys.listByUserId(user.id);
  return c.json(passkeys.map(passkeyMetadata));
};

export const deleteOwnPasskey = async (c: AuthedContext) => {
  if (!requireSession(c)) return c.json({ error: 'This action requires a signed-in dashboard session.' }, 401);
  const user = userFromContext(c);
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id) || id < 1) return c.json({ error: 'Invalid passkey id.' }, 400);
  const deleted = await getRepo().userPasskeys.deleteById(user.id, id);
  if (!deleted) return c.json({ error: 'Passkey not found.' }, 404);
  return c.json({ ok: true });
};

export const passkeyLoginOptions = async (c: CtxWithJson<typeof passkeyAuthOptionsBody>) => {
  const repo = getRepo();
  const config = webauthnConfig(c);
  const username = c.req.valid('json').username?.trim() ?? '';
  let user: User | null = null;
  let allowCredentials: Array<{ id: string; transports?: string[] }> | undefined;
  if (username !== '') {
    user = await repo.users.findByUsername(username);
    if (user) {
      const passkeys = await repo.userPasskeys.listByUserId(user.id);
      if (passkeys.length > 0) {
        allowCredentials = passkeys.map(passkey => {
          const transports = parseTransports(passkey.transports);
          return transports
            ? { id: passkey.credentialId, transports }
            : { id: passkey.credentialId };
        });
      }
    }
  }
  const options = await generateAuthenticationOptions({
    rpID: config.rpID,
    ...(allowCredentials ? { allowCredentials } : {}),
    userVerification: 'preferred',
  });
  const challengeKey = randomToken();
  const now = new Date();
  await repo.authChallenges.create({
    challengeKey,
    kind: 'passkey-login',
    userId: user?.id ?? null,
    payload: JSON.stringify({ challenge: options.challenge, userId: user?.id ?? null }),
    expiresAt: new Date(now.getTime() + 5 * 60_000).toISOString(),
    createdAt: now.toISOString(),
    attempts: 0,
  });
  return c.json({ options, challengeKey });
};

export const passkeyLoginVerify = async (c: CtxWithJson<typeof passkeyAuthVerifyBody>) => {
  const repo = getRepo();
  const body = c.req.valid('json');
  const now = new Date();
  const challenge = await repo.authChallenges.get(body.challengeKey, 'passkey-login', now.toISOString());
  if (!challenge) return c.json({ error: 'Passkey challenge expired; try again.' }, 400);
  const response = body.response as Partial<AuthenticationResponseJSON> | null;
  if (!response || typeof response.id !== 'string') {
    await repo.authChallenges.delete(body.challengeKey);
    return c.json({ error: 'Invalid passkey response.' }, 400);
  }
  const passkey = await repo.userPasskeys.findByCredentialId(response.id);
  const payload = (() => {
    try {
      return JSON.parse(challenge.payload) as { challenge?: string; userId?: number | null };
    } catch {
      return null;
    }
  })();
  if (!passkey || !payload?.challenge || (challenge.userId !== null && challenge.userId !== passkey.userId)) {
    await repo.authChallenges.delete(body.challengeKey);
    return c.json({ error: 'Passkey is not registered.' }, 400);
  }
  const user = await repo.users.getById(passkey.userId);
  if (!user) {
    await repo.authChallenges.delete(body.challengeKey);
    return c.json({ error: 'Account not found.' }, 400);
  }
  if (user.enabled === false) {
    await repo.authChallenges.delete(body.challengeKey);
    return c.json({ error: 'This account has been disabled.' }, 403);
  }
  const config = webauthnConfig(c);
  try {
    const transports = parseTransports(passkey.transports);
    const credential = {
      id: passkey.credentialId,
      publicKey: base64UrlToBytes(passkey.publicKey) as Uint8Array<ArrayBuffer>,
      counter: passkey.counter,
      ...(transports ? { transports } : {}),
    };
    const verification = await verifyAuthenticationResponse({
      response: body.response as AuthenticationResponseJSON,
      expectedChallenge: payload.challenge,
      expectedOrigin: config.origin,
      expectedRPID: config.rpID,
      credential,
      requireUserVerification: false,
    });
    await repo.authChallenges.delete(body.challengeKey);
    if (!verification.verified) return c.json({ error: 'Passkey could not be verified.' }, 400);
    await repo.userPasskeys.updateCounter(passkey.id, verification.authenticationInfo.newCounter, now.toISOString());
    // A user-verified passkey (biometric/PIN) is hardware-backed MFA; if the
    // authenticator did not perform user verification and the account has 2FA
    // enabled, step up to TOTP before issuing the session.
    return c.json(await completeLoginResponse(user, {
      skipTwoFactor: verification.authenticationInfo.userVerified,
    }));
  } catch (error) {
    await repo.authChallenges.delete(body.challengeKey);
    return c.json({ error: error instanceof Error ? error.message : 'Passkey verification failed.' }, 400);
  }
};
