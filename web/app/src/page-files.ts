// The files each page is made of, known before any of them has arrived.
//
// Left to itself the browser learns of them one layer at a time: the document
// names the shell, the shell picks the page and the locale, the page names what
// it imports, and every layer costs a round trip. ../page-files-script.ts
// writes the whole table into index.html instead, together with `startPage`,
// which asks for the opened page's files next to the shell's.
export interface PageFiles {
  /** Served paths; `pages` and `locales` index into it. */
  files: readonly string[];
  /** The source of an expression matching the page's pathname, and its files. */
  pages: readonly (readonly [pattern: string, files: readonly number[]])[];
  locales: Readonly<Record<string, number>>;
}

declare global {
  interface Window {
    // Absent under the dev server, which serves modules rather than files.
    __flowayPageFiles?: PageFiles;
    __flowayEarlyRequests?: EarlyRequests;
  }
}

/** What every page load asks the gateway first, under the token it was asked with. */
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
  for (const path of ['/api/site-settings', signedIn ? '/auth/me' : '/api/oauth/providers']) {
    const response = fetch(path, signedIn ? { headers: { 'x-floway-session': token } } : {});
    // Whoever takes it hears of the failure; nobody has to take it.
    response.catch(() => {});
    responses.set(path, response);
  }
  window.__flowayEarlyRequests = { token, responses };

  let path = location.pathname.replace(/(.)\/+$/, '$1');
  // Where the route guards are about to send this visitor.
  if (path === '/' && signedIn) path = '/dashboard';
  if (path.startsWith('/dashboard') && !signedIn) path = '/';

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

/**
 * Fetches the files of the page at `path`, or of every page, once the browser
 * has nothing better to do, so that opening one only waits for its data.
 */
export const preloadPagesWhenIdle = (path?: string): void => {
  const table = window.__flowayPageFiles;
  if (!table) return;
  if ((navigator as { connection?: NetworkInformation }).connection?.saveData) return;
  const preload = (): void => {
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
  };
  // Safari has no idle callback.
  if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(preload, { timeout: 5000 });
  else setTimeout(preload, 1000);
};
