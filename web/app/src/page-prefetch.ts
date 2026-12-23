import { API_KEYS_ROOT, fetchApiKeysSection } from './components/api-keys/data-store';
import { loadPage, onPagesForgotten, keptWithin } from './page-data';
import { savesData, whenIdle } from './page-files';

/** Kept data this recent is ready as it is: opening the page asks for the current state anyway. */
const READY_MS = 5 * 60_000;

type Prefetch = (request: Request, params: Record<string, string>) => Promise<unknown>;
type Loader = (args: { request: Request; params: never }) => Promise<unknown>;

const loaderOf = (route: () => Promise<{ clientLoader: unknown }>): Prefetch => async (request, params) =>
  await ((await route()).clientLoader as Loader)({ request, params: params as never });

// The pages that load data through ./page-data.ts. One that is missing here
// opens as fast as the gateway answers; the plugin pages are, on purpose, since
// what they show has to be current.
const prefetches: readonly (readonly [pattern: RegExp, prefetch: Prefetch])[] = [
  [/^\/dashboard$/, loaderOf(() => import('./routes/dashboard-index'))],
  [/^\/dashboard\/playground$/, loaderOf(() => import('./routes/dashboard-playground'))],
  [/^\/dashboard\/providers\/upstreams$/, loaderOf(() => import('./routes/dashboard-providers-upstreams'))],
  [/^\/dashboard\/providers\/upstreams\/new\/(?<kind>[^/]+)$/, loaderOf(() => import('./routes/dashboard-providers-upstreams-new'))],
  [/^\/dashboard\/providers\/upstreams\/(?<id>[^/]+)$/, loaderOf(() => import('./routes/dashboard-providers-upstreams-edit'))],
  [/^\/dashboard\/providers\/upstreams\/(?<id>[^/]+)\/copy$/, loaderOf(() => import('./routes/dashboard-providers-upstreams-copy'))],
  [/^\/dashboard\/providers\/search$/, loaderOf(() => import('./routes/dashboard-providers-search'))],
  [/^\/dashboard\/providers\/proxy$/, loaderOf(() => import('./routes/dashboard-providers-proxy'))],
  [/^\/dashboard\/providers\/model-aliases$/, loaderOf(() => import('./routes/dashboard-providers-model-aliases'))],
  // Not the route's loader, which also hands the data to the section's store.
  [/^\/dashboard\/services\/api-keys(?:\/[^/]+)?$/, request => loadPage(request, fetchApiKeysSection, { key: API_KEYS_ROOT })],
  [/^\/dashboard\/monitor\/requests$/, loaderOf(() => import('./routes/dashboard-monitor-requests'))],
  [/^\/dashboard\/monitor\/usage$/, loaderOf(() => import('./routes/dashboard-monitor-usage'))],
  [/^\/dashboard\/monitor\/performance$/, loaderOf(() => import('./routes/dashboard-monitor-performance'))],
  [/^\/dashboard\/admin\/users$/, loaderOf(() => import('./routes/dashboard-admin-users'))],
  [/^\/dashboard\/admin\/permissions$/, loaderOf(() => import('./routes/dashboard-admin-permissions'))],
  [/^\/dashboard\/admin\/site-settings$/, loaderOf(() => import('./routes/dashboard-admin-site-settings'))],
  [/^\/dashboard\/settings$/, loaderOf(() => import('./routes/dashboard-settings'))],
];

/** Loads the page at `address` for a visit that may follow. Whoever opens it is told what went wrong. */
export const prefetchPage = async (address: string): Promise<void> => {
  const url = new URL(address, location.origin);
  if (url.origin !== location.origin || savesData()) return;
  for (const [pattern, prefetch] of prefetches) {
    const match = pattern.exec(url.pathname);
    if (!match) continue;
    const params = Object.fromEntries(Object.entries(match.groups ?? {}).map(([name, value]) => [name, decodeURIComponent(value)]));
    try {
      await prefetch(new Request(url), params);
    } catch {
      // A guard's redirect, or the failure that opening the page would report.
    }
    return;
  }
};

/**
 * Keeps the pages at `addresses` ready to open: one after the other as soon as
 * the browser has nothing better to do, and again once a change has made what
 * was kept of them worthless. Returns what ends it.
 */
export const keepPagesReady = (addresses: readonly string[]): (() => void) => {
  let round = {};
  const start = (): void => {
    const own = round = {};
    const run = async (): Promise<void> => {
      for (const address of addresses) {
        if (round !== own) return;
        if (!keptWithin(new URL(address, location.origin).href, READY_MS)) await prefetchPage(address);
      }
    };
    whenIdle(() => void run());
  };
  let waiting: ReturnType<typeof setTimeout> | undefined;
  const stopListening = onPagesForgotten(() => {
    round = {};
    clearTimeout(waiting);
    // Changes come in bursts, and the page that made one reads its own data first.
    waiting = setTimeout(start, 1000);
  });
  start();
  return () => {
    round = {};
    clearTimeout(waiting);
    stopListening();
  };
};

/** Starts loading a page when a link to it is pointed at or focused, ahead of the click. */
export const prefetchPointedLinks = (): (() => void) => {
  const events = ['pointerover', 'focusin', 'touchstart'] as const;
  let last: string | undefined;
  const onEvent = (event: Event): void => {
    const address = event.target instanceof Element ? event.target.closest('a[href]')?.getAttribute('href') ?? undefined : undefined;
    if (address === last) return;
    last = address;
    if (address?.startsWith('/dashboard')) void prefetchPage(address);
  };
  for (const name of events) document.addEventListener(name, onEvent, { passive: true });
  return () => {
    for (const name of events) document.removeEventListener(name, onEvent);
  };
};
