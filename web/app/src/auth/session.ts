export const flowayTokenStorageKey = 'floway-token';
const storedSessionKey = 'floway-session';
export const flowaySessionHeader = 'x-floway-session';

const sessionInvalidatedEvent = 'floway-session-invalidated';

// Guards the build-time prerender pass, which has no DOM. Storage switched off
// is deliberately unguarded: a session that cannot persist should throw.
const hasWindow = (): boolean => typeof window !== 'undefined';

export const getSessionToken = (): string | null => {
  if (!hasWindow()) return null;
  return window.localStorage.getItem(flowayTokenStorageKey);
};

export const setSessionToken = (token: string): void => {
  if (!hasWindow()) return;
  window.localStorage.setItem(flowayTokenStorageKey, token);
};

export const clearSessionToken = (): void => {
  if (!hasWindow()) return;
  window.localStorage.removeItem(flowayTokenStorageKey);
};

// What the gateway last answered for the token, kept beside it so that the next
// page load need not wait for that answer. It names the token it came from, and
// counts for no other.
export const readStoredSession = <T extends { token: string }>(): T | null => {
  if (!hasWindow()) return null;
  const stored = window.localStorage.getItem(storedSessionKey);
  if (stored === null) return null;
  const session = JSON.parse(stored) as T;
  return session.token === getSessionToken() ? session : null;
};

export const writeStoredSession = (session: { token: string } | null): void => {
  if (!hasWindow()) return;
  if (session === null) window.localStorage.removeItem(storedSessionKey);
  else window.localStorage.setItem(storedSessionKey, JSON.stringify(session));
};

export const invalidateSession = (expectedToken: string | null): void => {
  if (getSessionToken() !== expectedToken) return;
  clearSessionToken();
  if (!hasWindow()) return;
  window.dispatchEvent(new Event(sessionInvalidatedEvent));
};

export const onSessionInvalidated = (listener: () => void): (() => void) => {
  if (!hasWindow()) return () => undefined;
  window.addEventListener(sessionInvalidatedEvent, listener);
  return () => window.removeEventListener(sessionInvalidatedEvent, listener);
};
