import { getSessionToken } from './auth/session';

// What each page last loaded, so that opening it again shows that at once while
// the gateway is asked for the current state behind it.
//
// A page's `clientLoader` authenticates and then loads through `loadPage`. The
// component reads its loader data through ./use-page-data.tsx, which puts the
// gateway's newer answer on screen when it comes. ./page-prefetch.ts runs the
// same loaders before anybody has clicked.

/** Data this recent is not asked for again behind the page showing it. */
const CURRENT_MS = 5_000;
/** How recent the data behind a form for something new has to be: the names and colours already taken. */
export const BLANK_FORM_MS = 30_000;
const STORED_MAX_AGE_MS = 7 * 24 * 60 * 60_000;
const storedPrefix = 'floway-page:';

interface Kept {
  data: object;
  loadedAt: number;
  /** The session it was loaded with; it counts for no other. */
  token: string | null;
}

interface Load {
  token: string | null;
  promise: Promise<object>;
}

export interface PageLoadOptions {
  /** What the data is kept under, when that is not the requested address. */
  key?: string;
  /** Keeps it across page loads too. Never for a page whose data holds a credential. */
  stored?: boolean;
  /**
   * The oldest data that will do, shown as it is and not refreshed behind the
   * page: for a form that is filled in from its first render on.
   */
  settledWithinMs?: number;
}

const kept = new Map<string, Kept>();
const loads = new Map<string, Load>();
const refreshes = new WeakMap<object, Promise<object | undefined>>();

// The build whose code wrote a stored page. The dev server has none and stores nothing.
const buildVersion = (): string | undefined => window.__flowayPageFiles?.version;

const pathOf = (key: string): string => key.replace(/\?.*$/s, '');

export const pageKeyOf = (url: string): string => {
  const { pathname, searchParams } = new URL(url);
  // React Router's own mark for an index route.
  if (searchParams.get('index') === '') searchParams.delete('index');
  const search = searchParams.toString();
  return pathname.replace(/(.)\/+$/, '$1') + (search === '' ? '' : `?${search}`);
};

const readStored = (key: string): Kept | undefined => {
  const version = buildVersion();
  if (version === undefined) return undefined;
  const text = localStorage.getItem(storedPrefix + pathOf(key));
  if (text === null) return undefined;
  const stored = JSON.parse(text) as Kept & { key: string; version: string };
  if (stored.version !== version || stored.key !== key || Date.now() - stored.loadedAt > STORED_MAX_AGE_MS) return undefined;
  return { data: stored.data, loadedAt: stored.loadedAt, token: stored.token };
};

const store = (key: string, page: Kept): void => {
  const version = buildVersion();
  if (version === undefined) return;
  const name = storedPrefix + pathOf(key);
  try {
    localStorage.setItem(name, JSON.stringify({ key, version, ...page }));
  } catch {
    // No room for it. The page is then loaded like one never opened before.
    localStorage.removeItem(name);
  }
};

const recall = (key: string, stored: boolean): Kept | undefined => {
  const page = kept.get(key) ?? (stored ? readStored(key) : undefined);
  if (page === undefined || page.token !== getSessionToken()) return undefined;
  kept.set(key, page);
  return page;
};

/** Whether what is kept of the page at `url` was loaded less than `ms` ago. */
export const keptWithin = (url: string, ms: number): boolean => {
  const page = recall(pageKeyOf(url), true);
  return page !== undefined && Date.now() - page.loadedAt < ms;
};

// Loader data names what failed in `error` or `…Error`.
const failuresOf = (data: object): object =>
  Object.fromEntries(Object.entries(data).filter(([name, value]) => /^error$|Error$/.test(name) && value !== null && value !== undefined));

const hasFailures = (data: object): boolean => Object.keys(failuresOf(data)).length > 0;

const load = (key: string, run: () => Promise<object>, stored: boolean): Load => {
  const token = getSessionToken();
  const running = loads.get(key);
  if (running?.token === token) return running;
  const started: Load = {
    token,
    promise: run().then(data => {
      // Forgotten meanwhile: what it read may be from before the change.
      if (loads.get(key) !== started) return data;
      loads.delete(key);
      if (hasFailures(data) || getSessionToken() !== token) return data;
      const page = { data, loadedAt: Date.now(), token };
      kept.set(key, page);
      if (stored) setTimeout(() => {
        if (kept.get(key) === page) store(key, page);
      });
      return data;
    }, (failure: unknown) => {
      if (loads.get(key) === started) {
        loads.delete(key);
        forget(key);
      }
      throw failure;
    }),
  };
  loads.set(key, started);
  return started;
};

const refresh = async (key: string, shown: object, run: () => Promise<object>, stored: boolean): Promise<object | undefined> => {
  const token = getSessionToken();
  const started = load(key, run, stored);
  const generation = forgotten;
  const data = await started.promise;
  if (forgotten !== generation || getSessionToken() !== token) return undefined;
  // A failed read says nothing about what was loaded before it.
  if (hasFailures(data)) return { ...shown, ...failuresOf(data) };
  return JSON.stringify(data) === JSON.stringify(shown) ? undefined : data;
};

/**
 * The data of the page at `request`: what is kept of it, while newer data loads
 * behind it, or else what `run` loads.
 */
export const loadPage = async <T extends object>(
  request: Pick<Request, 'url'>,
  run: () => Promise<T>,
  { key = pageKeyOf(request.url), stored = false, settledWithinMs }: PageLoadOptions = {},
): Promise<T> => {
  const page = recall(key, stored);
  const age = page === undefined ? Infinity : Date.now() - page.loadedAt;
  if (page === undefined || (settledWithinMs !== undefined && age > settledWithinMs)) {
    return await load(key, run, stored).promise as T;
  }
  // Its own object for every visit, which is what the visit's refresh hangs on.
  const shown = { ...page.data } as T;
  if (settledWithinMs === undefined && age > CURRENT_MS) {
    const newer = refresh(key, page.data, run, stored);
    // The page on screen hears of a failure; a prefetch has nobody to tell.
    newer.catch(() => {});
    refreshes.set(shown, newer);
  }
  return shown;
};

/**
 * The data loading behind a page that was opened with kept data: undefined for
 * one that was not, and resolving to undefined when nothing has changed.
 */
export const newerPageData = <T extends object>(shown: T): Promise<T | undefined> | undefined =>
  refreshes.get(shown) as Promise<T | undefined> | undefined;

let forgotten = 0;
const forgetListeners = new Set<() => void>();

const forget = (key: string): void => {
  kept.delete(key);
  localStorage.removeItem(storedPrefix + pathOf(key));
};

/**
 * Drops every signed-in page's data, and keeps loads that are under way from
 * being kept: after a change nothing from before it is shown again.
 */
export const forgetPages = (): void => {
  forgotten += 1;
  loads.clear();
  for (const [key, page] of kept) if (page.token !== null) kept.delete(key);
  const names = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index)!);
  for (const name of names.filter(name => name.startsWith(storedPrefix))) {
    if ((JSON.parse(localStorage.getItem(name)!) as Kept).token !== null) localStorage.removeItem(name);
  }
  for (const listener of forgetListeners) listener();
};

export const onPagesForgotten = (listener: () => void): (() => void) => {
  forgetListeners.add(listener);
  return () => forgetListeners.delete(listener);
};

// Sent with a body, but they change nothing a page shows: trying a configuration
// out, and the signs of life an agent's setup sends while its page is open.
const READING_POSTS = /\/(?:test|validate|heartbeat)$/;

/** Whether an accepted request may have changed what some page shows. */
export const changesPages = (input: RequestInfo | URL, init: RequestInit | undefined): boolean => {
  const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
  if (/^(?:GET|HEAD)$/i.test(method)) return false;
  const url = input instanceof Request ? input.url : String(input);
  return !READING_POSTS.test(new URL(url, location.origin).pathname);
};
