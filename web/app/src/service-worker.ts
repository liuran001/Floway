import { savesData, whenIdle } from './page-files';

const reloadedKey = 'floway-reloaded-at';
const RELOAD_INTERVAL_MS = 60_000;

let newVersion = false;
let touched = false;

// While a deployment rolls out, one answer can be of the new version and the
// next of the old one again; the page must not follow every turn.
const reloadOnce = (): void => {
  if (Date.now() - Number(sessionStorage.getItem(reloadedKey)) < RELOAD_INTERVAL_MS) return;
  sessionStorage.setItem(reloadedKey, String(Date.now()));
  window.location.reload();
};

/**
 * Has ../public/service-worker.js open the dashboard from the browser's own
 * storage from the next visit on.
 *
 * A visit after a deployment therefore begins on the previous version. Its page
 * is replaced as soon as the new one has arrived, or, once the visitor has begun
 * to use it, with the next page they open.
 */
export const startServiceWorker = (): void => {
  // The dev server's modules are not files to keep, and plain HTTP offers no worker.
  const version = window.__flowayPageFiles?.version;
  if (version === undefined || !('serviceWorker' in navigator)) return;
  for (const name of ['pointerdown', 'keydown'] as const) {
    window.addEventListener(name, () => { touched = true; }, { capture: true, once: true, passive: true });
  }
  let latest = 0;
  navigator.serviceWorker.addEventListener('message', (event: MessageEvent<{ type?: string; version?: string; time?: number }>) => {
    if (event.data?.type !== 'floway-version' || event.data.version === undefined) return;
    // An answer read before the new version arrived can come after its announcement.
    const { time = 0 } = event.data;
    if (time < latest) return;
    latest = time;
    newVersion = event.data.version !== version;
    if (newVersion && !touched) reloadOnce();
  });
  navigator.serviceWorker.controller?.postMessage({ type: 'floway-version?' });
  // A file of the previous version that was not kept and that no server has any more.
  // https://vite.dev/guide/build#load-error-handling
  window.addEventListener('vite:preloadError', () => {
    if (newVersion) reloadOnce();
  });
  if (savesData()) return;
  whenIdle(() => {
    navigator.serviceWorker.register('/service-worker.js').catch((error: unknown) => {
      // The dashboard works the same without it.
      console.warn('Floway could not register its service worker', error);
    });
  });
};

/** Whether the next page should be opened as a new document, to be of the new version. */
export const newVersionWaiting = (): boolean => newVersion;
