import { canViewPermissions } from '../access-control/permission-view.ts';
import { canViewUpstreams } from '../access-control/upstream-edit.ts';
import { type SessionCapabilities, userToSessionWire } from '../users/wire.ts';
import { getRepo, type User } from '@floway-dev/gateway-repo';

export const TWO_FACTOR_CHALLENGE_TTL_MS = 5 * 60_000;
export const MAX_TWO_FACTOR_ATTEMPTS = 5;

const randomChallengeToken = (): string => {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
};

export const sessionCapabilities = async (user: User): Promise<SessionCapabilities> => {
  const [canViewPermissionsValue, canViewUpstreamsValue] = await Promise.all([
    canViewPermissions(user),
    canViewUpstreams(user),
  ]);
  return {
    canViewPermissions: canViewPermissionsValue,
    canViewUpstreams: canViewUpstreamsValue,
  };
};

export const issueSessionResponse = async (
  user: User,
  options?: { readonly bypassPasswordChange?: boolean },
) => {
  const repo = getRepo();
  const bypassPasswordChange = options?.bypassPasswordChange === true;
  const [session, capabilities, preferences] = await Promise.all([
    repo.sessions.create(user.id, { bypassPasswordChange }),
    sessionCapabilities(user),
    repo.userPreferences.get(user.id),
  ]);
  return {
    token: session.id,
    user: userToSessionWire(user, capabilities, preferences, { bypassPasswordChange }),
  };
};

export const createTwoFactorChallenge = async (
  user: User,
  options?: { readonly bypassPasswordChange?: boolean },
): Promise<{ readonly requiresTwoFactor: true; readonly challengeToken: string }> => {
  const repo = getRepo();
  const now = new Date();
  const challengeToken = randomChallengeToken();
  await repo.authChallenges.deleteExpired(now.toISOString());
  await repo.authChallenges.create({
    challengeKey: challengeToken,
    kind: 'login-2fa',
    userId: user.id,
    payload: JSON.stringify({
      userId: user.id,
      bypassPasswordChange: options?.bypassPasswordChange === true,
    }),
    expiresAt: new Date(now.getTime() + TWO_FACTOR_CHALLENGE_TTL_MS).toISOString(),
    createdAt: now.toISOString(),
    attempts: 0,
  });
  return { requiresTwoFactor: true, challengeToken };
};

export const completeLoginResponse = async (
  user: User,
  options?: {
    readonly skipTwoFactor?: boolean;
    readonly bypassPasswordChange?: boolean;
  },
) => {
  const bypassPasswordChange = options?.bypassPasswordChange === true;
  if (options?.skipTwoFactor !== true) {
    const totp = await getRepo().userTotp.get(user.id);
    if (totp?.confirmedAt) {
      return await createTwoFactorChallenge(user, { bypassPasswordChange });
    }
  }
  return await issueSessionResponse(user, { bypassPasswordChange });
};
