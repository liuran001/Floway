import type { authLoginBody, authLoginTwoFactorBody } from '../schemas.ts';
import { dummyPasswordHash, hashPassword, isLegacyPasswordHash, verifyPassword } from '../shared/passwords.ts';
import { userToSessionWire } from '../users/wire.ts';
import {
  completeLoginResponse,
  issueSessionResponse,
  MAX_TWO_FACTOR_ATTEMPTS,
  sessionCapabilities,
} from './session.ts';
import { verifyRecoveryCode, verifyTotpCode } from './totp.ts';
import { getRepo, type User } from '@floway-dev/gateway-repo';
import {
  apiKeyFromContext,
  authMethodFromContext,
  resolveAuthenticatedAdminKey,
  sessionBypassPasswordChangeFromContext,
  sessionIdFromContext,
  userFromContext,
  type AuthedContext,
  type CtxWithJson,
} from '@floway-dev/gateway-runtime';

export interface ResolvedLogin {
  readonly user: User;
  readonly viaAdminKey: boolean;
}

export const resolveLoginUser = async (c: CtxWithJson<typeof authLoginBody>): Promise<ResolvedLogin | null> => {
  const { username, password } = c.req.valid('json');
  const repo = getRepo();

  if (username === '') {
    const admin = await resolveAuthenticatedAdminKey(c, repo, password);
    if (!admin) return null;
    // ADMIN_KEY is an operator break-glass credential stronger than the
    // migrated password. Bypass the password-change gate on this session
    // without mutating users.password_change_required in the database, so a
    // subsequent username+password sign-in still enforces rotation.
    return { user: admin, viaAdminKey: true };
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
    return { user: upgraded, viaAdminKey: false };
  }
  return { user, viaAdminKey: false };
};

export const authLogin = async (c: CtxWithJson<typeof authLoginBody>) => {
  const resolved = await resolveLoginUser(c);
  if (!resolved) return c.json({ error: 'Invalid username or password' }, 401);
  return c.json(await completeLoginResponse(resolved.user, {
    skipTwoFactor: resolved.viaAdminKey,
    bypassPasswordChange: resolved.viaAdminKey,
  }));
};

const parseTwoFactorPayload = (raw: string): { bypassPasswordChange: boolean } => {
  try {
    const parsed = JSON.parse(raw) as { bypassPasswordChange?: unknown };
    return { bypassPasswordChange: parsed.bypassPasswordChange === true };
  } catch {
    return { bypassPasswordChange: false };
  }
};

export const authLoginTwoFactor = async (c: CtxWithJson<typeof authLoginTwoFactorBody>) => {
  const { challengeToken, code } = c.req.valid('json');
  const repo = getRepo();
  const now = new Date();
  const challenge = await repo.authChallenges.get(challengeToken, 'login-2fa', now.toISOString());
  if (!challenge) {
    return c.json({ error: 'Two-factor challenge expired; sign in again.', code: 'two_factor_challenge_expired' }, 400);
  }
  const user = await repo.users.getById(challenge.userId ?? 0);
  const totp = user ? await repo.userTotp.get(user.id) : null;
  if (!user || !totp?.confirmedAt) {
    await repo.authChallenges.delete(challengeToken);
    return c.json({ error: 'Two-factor authentication is not configured.', code: 'two_factor_challenge_expired' }, 400);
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

  if (!verified) {
    const attempts = await repo.authChallenges.incrementAttempts(challengeToken);
    if (attempts >= MAX_TWO_FACTOR_ATTEMPTS) {
      await repo.authChallenges.delete(challengeToken);
      return c.json({ error: 'Too many invalid two-factor attempts; sign in again.', code: 'two_factor_challenge_expired' }, 400);
    }
    return c.json({
      error: 'Invalid two-factor code.',
      code: 'invalid_two_factor_code',
      remainingAttempts: MAX_TWO_FACTOR_ATTEMPTS - attempts,
    }, 400);
  }

  await repo.authChallenges.delete(challengeToken);
  const { bypassPasswordChange } = parseTwoFactorPayload(challenge.payload);
  return c.json(await issueSessionResponse(user, { bypassPasswordChange }));
};

export const authLogout = async (c: AuthedContext) => {
  const sessionId = sessionIdFromContext(c);
  if (sessionId) await getRepo().sessions.deleteById(sessionId);
  return c.json({ ok: true });
};

export const authMe = async (c: AuthedContext) => {
  const user = userFromContext(c);
  const authMethod = authMethodFromContext(c);
  const viaApiKey = authMethod === 'api-key';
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
    user: userToSessionWire(user, capabilities, preferences, {
      bypassPasswordChange: authMethod !== 'session' || sessionBypassPasswordChangeFromContext(c),
    }),
    viaApiKey,
    apiKey,
  });
};
