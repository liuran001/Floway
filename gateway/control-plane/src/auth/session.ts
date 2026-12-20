import { canViewPermissions } from '../access-control/permission-view.ts';
import { canViewUpstreams } from '../access-control/upstream-edit.ts';
import { type SessionCapabilities, userToSessionWire } from '../users/wire.ts';
import { getRepo, type User } from '@floway-dev/gateway-repo';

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

export const issueSessionResponse = async (user: User) => {
  const repo = getRepo();
  const [session, capabilities, preferences] = await Promise.all([
    repo.sessions.create(user.id),
    sessionCapabilities(user),
    repo.userPreferences.get(user.id),
  ]);
  return { token: session.id, user: userToSessionWire(user, capabilities, preferences) };
};
