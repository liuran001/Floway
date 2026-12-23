// The files each page is made of, known before any of them has arrived.
//
// Left to itself the browser learns of them one layer at a time: the document
// names the shell, the shell picks the page and the locale, the page names what
// it imports, and every layer costs a round trip. ../page-files-script.ts
// writes the whole table into index.html instead, together with `startPage`,
// which asks for the opened page's files next to the shell's.
export interface PageFiles {
  /** Differs between any two builds that differ. */
  version: string;
  /** Served paths; `pages` and `locales` index into it. */
  files: readonly string[];
  /** The source of an expression matching the page's pathname, and its files. */
  pages: readonly (readonly [pattern: string, files: readonly number[]])[];
  locales: Readonly<Record<string, number>>;
  /** What the pages in `pageRequests` ask the gateway for. */
  requests: typeof pageRequests;
}

/**
 * What the pages that keep nothing across a page load ask the gateway for (see
 * `stored` in ./page-data.ts), so that `startPage` can ask before their code
 * has started. `$1` is what the pattern captures.
 */
export const pageRequests: readonly (readonly [pattern: string, addresses: readonly string[]])[] = [
  ['^/dashboard/playground$', ['/api/keys', '/api/models']],
  ['^/dashboard/providers/upstreams$', ['/api/upstreams']],
  ['^/dashboard/providers/upstreams/([^/]+)$', ['/api/upstreams/$1', '/api/runtime-info', '/api/proxy-options?upstream_id=$1']],
  ['^/dashboard/providers/search$', ['/api/search-config', '/api/upstreams', '/api/models?aliases=false&include_unlisted=true']],
  ['^/dashboard/providers/proxy$', ['/api/proxies', '/api/proxies/backoffs']],
  ['^/dashboard/services/api-keys(?:/[^/]+)?$', ['/api/keys', '/api/upstream-options?view=key', '/api/models?include_unlisted=true', '/api/client-settings']],
];

declare global {
  interface Window {
    // Absent under the dev server, which serves modules rather than files.
    __flowayPageFiles?: PageFiles;
    __flowayEarlyRequests?: EarlyRequests;
  }
}

/** What a page load asks the gateway first, under the token it was asked with. */
export interface EarlyRequests {
  token: string | null;
  responses: Map<string, Promise<Response>>;
}

/**
 * Runs inline in index.html, written there as its own source text: it can reach
 * nothing outside itself. What it guesses about the visitor only decides which
 * files are asked for early.
 */
export function startPage(table: PageFiles): void {
  window.__flowayPageFiles = table;
  const token = localStorage.getItem('floway-token');
  const signedIn = token !== null;
  const responses = new Map<string, Promise<Response>>();
  window.__flowayEarlyRequests = { token, responses };

  let path = location.pathname.replace(/(.)\/+$/, '$1');
  // Where the route guards are about to send this visitor.
  if (path === '/' && signedIn) path = '/dashboard';
  if (path.startsWith('/dashboard') && !signedIn) path = '/';

  const early = ['/api/site-settings', signedIn ? '/auth/me' : '/api/oauth/providers'];
  for (const [pattern, addresses] of signedIn ? table.requests : []) {
    const match = new RegExp(pattern).exec(path);
    if (match) early.push(...addresses.map(address => address.replace('$1', () => match[1]!)));
  }
  for (const address of early) {
    const response = fetch(address, signedIn ? { headers: { 'x-floway-session': token } } : {});
    // Whoever takes it hears of the failure; nobody has to take it.
    response.catch(() => {});
    responses.set(address, response);
  }

  const wanted = new Set(table.pages.find(([pattern]) => new RegExp(pattern).test(path))?.[1]);
  const session = JSON.parse(localStorage.getItem('floway-session') ?? 'null');
  for (const language of [navigator.language, session?.user?.preferences?.language]) {
    if (language) wanted.add(table.locales[/^zh\b/i.test(language) ? 'zh-Hans' : 'en']!);
  }
  for (const index of wanted) {
    const link = document.createElement('link');
    link.rel = 'modulepreload';
    link.href = table.files[index]!;
    document.head.append(link);
  }
}

/** The answer to a request that `startPage` has already sent, once. */
export const takeEarlyResponse = (input: RequestInfo | URL, init: RequestInit | undefined, token: string | null): Promise<Response> | undefined => {
  const early = window.__flowayEarlyRequests;
  if (!early || early.token !== token || typeof input !== 'string' || (init?.method ?? 'GET') !== 'GET') return undefined;
  const response = early.responses.get(input);
  early.responses.delete(input);
  return response;
};

interface NetworkInformation {
  readonly saveData?: boolean;
}

/** Whether the visitor asked for nothing to be fetched that may not be needed. */
export const savesData = (): boolean => (navigator as { connection?: NetworkInformation }).connection?.saveData === true;

/** Runs `task` once the browser has nothing better to do. */
export const whenIdle = (task: () => void): void => {
  // Safari has no idle callback.
  if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(task, { timeout: 5000 });
  else setTimeout(task, 1000);
};

/**
 * Fetches the files of the page at `path`, or of every page, once the browser
 * has nothing better to do, so that opening one only waits for its data.
 */
export const preloadPagesWhenIdle = (path?: string): void => {
  const table = window.__flowayPageFiles;
  if (!table || savesData()) return;
  whenIdle(() => {
    const present = new Set([...document.querySelectorAll('link[rel="modulepreload"]')].map(link => link.getAttribute('href')));
    const wanted = new Set(table.pages.flatMap(([pattern, files]) => path === undefined || new RegExp(pattern).test(path) ? files : []));
    for (const index of wanted) {
      const file = table.files[index]!;
      if (present.has(file)) continue;
      const link = document.createElement('link');
      link.rel = 'modulepreload';
      link.fetchPriority = 'low';
      link.href = file;
      document.head.append(link);
    }
  });
};
