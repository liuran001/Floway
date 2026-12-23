// Opens the dashboard from the browser's own storage, without waiting for the
// network, and fetches the current version behind it.
//
// It answers two kinds of request and leaves every other one alone, the
// gateway's API among them: navigations to the dashboard's own pages, which all
// receive the one index.html, and the files under /assets/, whose names carry a
// hash of their content. ../src/service-worker.ts registers it and moves open
// pages on to a new version.

// One cache per version, holding its index.html and what was fetched beyond the
// files that names. The version before the current one stays, for the pages still
// open on it.
const PREFIX = 'floway-dashboard-';
// The files the kept versions' index.html name, most of which they share.
const FILES = 'floway-files';
const MARKER = '/__version-time';

const isPage = pathname => pathname === '/' || pathname === '/dashboard' || pathname.startsWith('/dashboard/');

/** The dashboard's caches, newest first. */
const versions = async () => {
  const names = (await caches.keys()).filter(name => name.startsWith(PREFIX));
  const times = await Promise.all(names.map(async name => Number(await (await (await caches.open(name)).match(MARKER))?.text() ?? 0)));
  // One without its time was never finished.
  return names.map((name, index) => ({ name, time: times[index] })).filter(({ time }) => time > 0).sort((a, b) => b.time - a.time);
};

const storedPage = async () => {
  const [current] = await versions();
  return current && await (await caches.open(current.name)).match('/');
};

// With the time it arrived, by which a page tells a late answer from the latest one.
const announcement = async () => {
  const [current] = await versions();
  if (!current) return undefined;
  const page = await (await caches.open(current.name)).match('/');
  return page && { type: 'floway-version', version: versionOf(await page.text()), time: current.time };
};

const fingerprint = async text => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].slice(0, 8).map(byte => byte.toString(16).padStart(2, '0')).join('');
};

// As ../page-files-script.ts writes them into index.html.
const versionOf = html => /"version":"(\w+)"/.exec(html)?.[1];
const filesOf = html => new Set(html.match(/\/assets\/[\w.-]+\.(?:js|css|svg|woff2?)/g));

let updating;

/** Fetches index.html and, when it is another one, everything it names before it takes over. */
const update = () => updating ??= (async () => {
  const response = await fetch('/', { cache: 'no-cache', headers: { accept: 'text/html' } });
  if (response.redirected || (response.status >= 400 && response.status < 500)) {
    // Something in front of the gateway wants to see the visitor first.
    for (const { name } of await versions()) await caches.delete(name);
    await caches.delete(FILES);
    return;
  }
  if (!response.ok || !response.headers.get('content-type')?.startsWith('text/html')) return;
  const html = await response.clone().text();
  const name = PREFIX + await fingerprint(html);
  const known = await versions();
  if (known[0]?.name === name) return;

  const files = await caches.open(FILES);
  const present = new Set((await files.keys()).map(({ url }) => new URL(url).pathname));
  const wanted = filesOf(html);
  await Promise.all([...wanted].filter(file => !present.has(file)).map(async file => {
    const answer = await fetch(file);
    if (!answer.ok) throw new Error(`${file} answered ${answer.status}`);
    await files.put(file, answer);
  }));
  const cache = await caches.open(name);
  await cache.put('/', response);
  const time = Date.now();
  await cache.put(MARKER, new Response(String(time)));
  if (known.length > 0) {
    const message = { type: 'floway-version', version: versionOf(html), time };
    for (const client of await self.clients.matchAll({ type: 'window' })) client.postMessage(message);
  }

  const kept = new Set([name, known[0]?.name]);
  for (const other of await caches.keys()) if (other.startsWith(PREFIX) && !kept.has(other)) await caches.delete(other);
  const before = known.length > 0 ? await (await (await caches.open(known[0].name)).match('/')).text() : '';
  const named = filesOf(before);
  for (const file of present) if (!wanted.has(file) && !named.has(file)) await files.delete(file);
})().finally(() => { updating = undefined; });

const asset = async request => {
  const stored = await caches.match(request, { ignoreVary: true });
  if (stored) return stored;
  const response = await fetch(request);
  const [current] = await versions();
  if (current && response.ok) await (await caches.open(current.name)).put(request, response.clone());
  return response;
};

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    // Nothing the gateway answers has to wake this worker up first.
    // https://developer.mozilla.org/en-US/docs/Web/API/InstallEvent/addRoutes
    await event.addRoutes?.(['/api/*', '/auth/*', '/v1/*'].map(pathname => ({ condition: { urlPattern: new URLPattern({ pathname }) }, source: 'network' })));
    await update();
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

// A page asks once it listens: the announcement of a new version may have been earlier.
self.addEventListener('message', event => {
  if (event.data?.type !== 'floway-version?') return;
  event.waitUntil((async () => {
    const message = await announcement();
    if (message) event.source?.postMessage(message);
  })());
});

self.addEventListener('fetch', event => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (request.mode === 'navigate' && isPage(url.pathname)) {
    event.respondWith((async () => {
      const stored = await storedPage();
      // A version check that fails leaves things as they are; the next visit makes another.
      event.waitUntil(update().catch(() => {}));
      return stored ?? await fetch(request);
    })());
  } else if (url.pathname.startsWith('/assets/') && !request.headers.has('range')) {
    event.respondWith(asset(request));
  }
});
