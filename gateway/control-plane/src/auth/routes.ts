import type { authLoginBody, authLoginTwoFactorBody } from '../schemas.ts';
import { dummyPasswordHash, hashPassword, isLegacyPasswordHash, verifyPassword } from '../shared/passwords.ts';
import { verifyRecoveryCode, verifyTotpCode } from './totp.ts';
import { issueSessionResponse, sessionCapabilities } from './session.ts';
import { userToSessionWire } from '../users/wire.ts';
import { getRepo, type User } from '@floway-dev/gateway-repo';
import {
  apiKeyFromContext,
  authMethodFromContext,
  resolveAuthenticatedAdminKey,
  sessionIdFromContext,
  userFromContext,
  type AuthedContext,
  type CtxWithJson,
} from '@floway-dev/gateway-runtime';

const randomToken = (): string => {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
};

export const resolveLoginUser = async (c: CtxWithJson<typeof authLoginBody>): Promise<User | null> => {
  const { username, password } = c.req.valid('json');
  const repo = getRepo();

  if (username === '') {
    const admin = await resolveAuthenticatedAdminKey(c, repo, password);
    if (admin?.passwordChangeRequired) {
      // ADMIN_KEY is an operator credential stronger than the migrated
      // password; do not lock the operator behind the legacy password gate.
      const cleared: User = { ...admin, passwordChangeRequired: false };
      await repo.users.save(cleared);
      return cleared;
    }
    return admin;
  }

  const user = await repo.users.findByUsername(username);
  // Burn equivalent PBKDF2 work on the no-user / no-hash branch so request
  // latency does not distinguish a real account from a missing one.
  if (!user?.passwordHash) {
    await verifyPassword(password, await dummyPasswordHash());
    return null;
  }
  if (!(await verifyPassword(password, user.passwordHash))) return null;
  if (isLegacyPasswordHash(user.passwordHash)) {
    // Upgrade migrated new-api hashes on first successful sign-in while keeping
    // the forced password-change gate so the legacy password stops working.
    const upgraded: User = {
      ...user,
      passwordHash: await hashPassword(password),
      passwordChangeRequired: true,
    };
    await repo.users.save(upgraded);
    return upgraded;
  }
  return user;
};

export const authLogin = async (c: CtxWithJson<typeof authLoginBody>) => {
  const user = await resolveLoginUser(c);
  if (!user) return c.json({ error: 'Invalid username or password' }, 401);
  const repo = getRepo();
  const totp = await repo.userTotp.get(user.id);
  if (totp?.confirmedAt) {
    const now = new Date();
    const challengeToken = randomToken();
    await repo.authChallenges.create({
      challengeKey: challengeToken,
      kind: 'login-2fa',
      userId: user.id,
      payload: JSON.stringify({ userId: user.id }),
      expiresAt: new Date(now.getTime() + 5 * 60_000).toISOString(),
      createdAt: now.toISOString(),
      attempts: 0,
    });
    return c.json({ requiresTwoFactor: true, challengeToken });
  }
  return c.json(await issueSessionResponse(user));
};

export const authLoginTwoFactor = async (c: CtxWithJson<typeof authLoginTwoFactorBody>) => {
  const { challengeToken, code } = c.req.valid('json');
  const repo = getRepo();
  const now = new Date();
  const challenge = await repo.authChallenges.get(challengeToken, 'login-2fa', now.toISOString());
  if (!challenge) return c.json({ error: 'Two-factor challenge expired; sign in again.' }, 400);
  const user = await repo.users.getById(challenge.userId ?? 0);
  const totp = user ? await repo.userTotp.get(user.id) : null;
  if (!user || !totp?.confirmedAt) {
    await repo.authChallenges.delete(challengeToken);
    return c.json({ error: 'Two-factor authentication is not configured.' }, 400);
  }

  let verified = false;
  if (/^\d{6}$/.test(code.trim())) {
    const result = await verifyTotpCode(totp.secret, code, now.getTime());
    if (result && result.step > totp.lastUsedStep) {
      await repo.userTotp.save({ ...totp, lastUsedStep: result.step });
      verified = true;
    }
  } else {
    const recoveryCodes = await repo.userRecoveryCodes.listByUserId(user.id);
    for (const item of recoveryCodes) {
      if (item.usedAt !== null) continue;
      if (await verifyRecoveryCode(item.codeHash, code) && await repo.userRecoveryCodes.markUsed(item.id, now.toISOString())) {
        verified = true;
        break;
      }
    }
  }

  await repo.authChallenges.delete(challengeToken);
  if (!verified) return c.json({ error: 'Invalid two-factor code.' }, 400);
  return c.json(await issueSessionResponse(user));
};

export const authLogout = async (c: AuthedContext) => {
  const sessionId = sessionIdFromContext(c);
  if (sessionId) await getRepo().sessions.deleteById(sessionId);
  return c.json({ ok: true });
};

export const authMe = async (c: AuthedContext) => {
  const user = userFromContext(c);
  const viaApiKey = authMethodFromContext(c) === 'api-key';
  let apiKey: { id: string; name: string } | null = null;
  if (viaApiKey) {
    const { id, name } = apiKeyFromContext(c);
    apiKey = { id, name };
  }
  const [capabilities, preferences] = await Promise.all([
    sessionCapabilities(user),
    getRepo().userPreferences.get(user.id),
  ]);
  return c.json({
    user: userToSessionWire(user, capabilities, preferences),
    viaApiKey,
    apiKey,
  });
};
