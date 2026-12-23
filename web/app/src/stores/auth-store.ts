import { create } from 'zustand';
import type { StoreApi } from 'zustand';

import { getCurrentSession, type AuthUser, type LoginResponse } from '../api/auth';
import { api, callApiNoContent, type GlobalError } from '../api/client';
import {
  clearSessionToken,
  getSessionToken,
  onSessionInvalidated,
  readStoredSession,
  setSessionToken,
  writeStoredSession,
} from '../auth/session';
import { forgetPages } from '../page-data';
import type { UserPreferences } from '@floway-dev/gateway-contracts';

// ../auth/session.ts owns the token. The store holds only what the gateway
// answered for one, and holds the two together, so a cached user can never be
// read against a token it did not come from.
interface AuthSession {
  token: string;
  user: AuthUser;
}

interface AuthStore {
  session: AuthSession | null;
  error: GlobalError | null;
  clear: () => void;
  logout: () => Promise<void>;
  /**
   * The account as last answered, without waiting for a request that may
   * already be confirming it. ../routes/dashboard.tsx starts the page over when
   * the confirmed account turns out to be another one.
   */
  initialize: () => Promise<AuthUser | null>;
  /** The account as the gateway answers for it now. */
  refresh: () => Promise<AuthUser | null>;
  primeFromLogin: (login: LoginResponse) => void;
  /** Writes preferences the server has already accepted into the cached user. */
  replacePreferences: (preferences: UserPreferences) => void;
}

let sessionRequest: {
  id: object;
  token: string;
  promise: Promise<AuthUser | null>;
} | null = null;

const sessionFor = (get: StoreApi<AuthStore>['getState'], token: string | null): AuthSession | null => {
  const { session } = get();
  return session?.token === token ? session : null;
};

const loadSession = (
  set: StoreApi<AuthStore>['setState'],
  get: StoreApi<AuthStore>['getState'],
  force: boolean,
): Promise<AuthUser | null> => {
  const token = getSessionToken();
  if (!token) {
    get().clear();
    return Promise.resolve(null);
  }

  const cached = sessionFor(get, token);
  if (!force && cached) return Promise.resolve(cached.user);
  if (sessionRequest?.token === token) return sessionRequest.promise;

  set({ session: cached, error: null });
  const requestId = {};
  const promise = getCurrentSession().then(result => {
    if (sessionRequest?.id !== requestId || getSessionToken() !== token) {
      return sessionFor(get, getSessionToken())?.user ?? null;
    }
    sessionRequest = null;
    if (result.data) {
      set({ session: { token, user: result.data.user }, error: null });
      return result.data.user;
    }
    if (result.error.status === 401) {
      get().clear();
      return null;
    }
    set({ session: sessionFor(get, token), error: result.error });
    return null;
  });
  sessionRequest = { id: requestId, token, promise };
  return promise;
};

export const useAuthStore = create<AuthStore>((set, get) => ({
  // The account the previous page load ended with. Its loaders can ask for their
  // data at once instead of one round trip later; the gateway authorizes each
  // of those requests by the token, whatever this says.
  session: readStoredSession<AuthSession>(),
  error: null,

  clear: () => {
    sessionRequest = null;
    clearSessionToken();
    forgetPages();
    set({
      session: null,
      error: null,
    });
  },

  // Local logout intent takes precedence when server-side revocation fails --
  // transport or status alike; the gateway expires any surviving session
  // independently.
  logout: async () => {
    await callApiNoContent(() => api.auth.logout.$post());
    get().clear();
  },

  initialize: () => loadSession(set, get, false),
  refresh: () => loadSession(set, get, true),

  primeFromLogin: login => {
    sessionRequest = null;
    setSessionToken(login.token);
    set({
      session: { token: login.token, user: login.user },
      error: null,
    });
  },

  replacePreferences: preferences => {
    const { session } = get();
    if (session === null) return;
    set({ session: { ...session, user: { ...session.user, preferences } } });
  },
}));

useAuthStore.subscribe(({ session }, previous) => {
  if (session !== previous.session) writeStoredSession(session);
});

onSessionInvalidated(() => useAuthStore.getState().clear());
