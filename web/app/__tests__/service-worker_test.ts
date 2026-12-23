import { beforeEach, describe, expect, it, vi } from 'vitest';

import source from '../public/service-worker.js?raw';

const ORIGIN = 'http://localhost';
const pathOf = (input: Request | string): string => new URL(typeof input === 'string' ? input : input.url, ORIGIN).pathname;

class FakeCache {
  readonly entries = new Map<string, Response>();
  match = async (input: Request | string) => this.entries.get(pathOf(input))?.clone();
  keys = async () => [...this.entries.keys()].map(path => ({ url: ORIGIN + path }));
  delete = async (input: Request | string) => this.entries.delete(pathOf(input));
  put = async (input: Request | string, response: Response) => { this.entries.set(pathOf(input), response); };
}

const storage = new Map<string, FakeCache>();
const caches = {
  keys: async () => [...storage.keys()],
  open: async (name: string) => storage.get(name) ?? storage.set(name, new FakeCache()).get(name)!,
  delete: async (name: string) => storage.delete(name),
  match: async (input: Request | string) => {
    for (const cache of storage.values()) if (cache.entries.has(pathOf(input))) return await cache.match(input);
    return undefined;
  },
};

let deployed: string;
let server: (path: string) => Response;
const requested: string[] = [];
const posted: unknown[] = [];
let handlers: Record<string, (event: never) => void>;

const pageOf = (version: string) => `<!DOCTYPE html><script>start({"version":"${version}","files":["/assets/page-${version}.js","/assets/react.js"]})</script>`;

const dispatch = async (type: string, event: Record<string, unknown>): Promise<Response | undefined> => {
  const waits: Promise<unknown>[] = [];
  let answer: Promise<Response> | undefined;
  handlers[type]!({
    ...event,
    waitUntil: (promise: Promise<unknown>) => { waits.push(promise); },
    respondWith: (promise: Promise<Response>) => { answer = promise; },
  } as never);
  const response = await answer;
  for (const wait of waits) await wait;
  return response;
};
const get = async (path: string, mode = 'navigate') => {
  const request = { url: ORIGIN + path, method: 'GET', mode, headers: new Headers() };
  return await (await dispatch('fetch', { request }))?.text();
};

beforeEach(async () => {
  storage.clear();
  requested.length = posted.length = 0;
  handlers = {};
  deployed = 'one';
  server = path => path === '/'
    ? new Response(pageOf(deployed), { headers: { 'content-type': 'text/html; charset=utf-8' } })
    : new Response(`content of ${path}`);
  vi.stubGlobal('caches', caches);
  const self = {
    addEventListener: (type: string, handler: (event: never) => void) => { handlers[type] = handler; },
    location: { origin: ORIGIN },
    skipWaiting: vi.fn(async () => {}),
    clients: { claim: vi.fn(async () => {}), matchAll: async () => [{ postMessage: (message: unknown) => posted.push(message) }] },
  };
  const fetch = async (input: Request | string) => {
    requested.push(pathOf(input));
    return server(pathOf(input));
  };
  // eslint-disable-next-line typescript/no-implied-eval -- a classic script, which no module can import
  new Function('self', 'fetch', source)(self, fetch);
  await dispatch('install', {});
  requested.length = 0;
});

describe('service worker', () => {
  it('opens every dashboard page and its files from storage', async () => {
    for (const path of ['/', '/dashboard', '/dashboard/monitor/usage']) expect(await get(path)).toBe(pageOf('one'));
    expect(await get('/assets/page-one.js', 'cors')).toBe('content of /assets/page-one.js');
    // Only the question whether there is another version.
    expect(new Set(requested)).toEqual(new Set(['/']));
  });

  it('leaves the gateway and every other page to the network', async () => {
    for (const [path, mode] of [['/api/keys', 'cors'], ['/v1/models', 'cors'], ['/oauth/github', 'navigate'], ['/api/export', 'navigate']] as const) {
      expect(await get(path, mode)).toBeUndefined();
    }
  });

  it('moves to a new version once all of it has arrived, and tells the open pages', async () => {
    deployed = 'two';
    expect(await get('/dashboard')).toBe(pageOf('one'));
    expect(posted).toEqual([{ type: 'floway-version', version: 'two', time: expect.any(Number) }]);
    expect(await get('/dashboard')).toBe(pageOf('two'));
    // The page still open on the version before finds its files.
    expect(await get('/assets/page-one.js', 'cors')).toBe('content of /assets/page-one.js');

    // Nor is what both versions have fetched twice.
    expect(requested).not.toContain('/assets/react.js');

    deployed = 'three';
    await get('/dashboard');
    expect(await get('/dashboard')).toBe(pageOf('three'));
    expect([...storage.values()].flatMap(cache => [...cache.entries.keys()]).filter(path => path.startsWith('/assets/')).sort())
      .toEqual(['/assets/page-three.js', '/assets/page-two.js', '/assets/react.js']);
    expect(storage.size).toBe(3);
  });

  it('stays on the version it has while the new one cannot be had whole', async () => {
    deployed = 'two';
    const whole = server;
    server = path => path === '/assets/page-two.js' ? new Response('gone', { status: 404 }) : whole(path);
    await get('/dashboard');
    expect(await get('/dashboard')).toBe(pageOf('one'));
    server = () => new Response('bad gateway', { status: 502 });
    await get('/dashboard');
    expect(await get('/dashboard')).toBe(pageOf('one'));
    expect(posted).toEqual([]);
  });

  it('gives way to whatever wants to see the visitor first', async () => {
    server = () => new Response('who are you', { status: 403 });
    await get('/dashboard');
    expect(await get('/dashboard')).toBe('who are you');
  });

  it('answers a page that asks which version is stored', async () => {
    const postMessage = vi.fn();
    await dispatch('message', { data: { type: 'floway-version?' }, source: { postMessage } });
    expect(postMessage).toHaveBeenCalledWith({ type: 'floway-version', version: 'one', time: expect.any(Number) });
  });
});

describe('a page the service worker opened', () => {
  it('is not talked out of a new version by an answer from before it', async () => {
    const worker = Object.assign(new EventTarget(), { controller: null, register: vi.fn(async () => {}) });
    vi.stubGlobal('navigator', { serviceWorker: worker });
    vi.stubGlobal('window', Object.assign(new EventTarget(), { __flowayPageFiles: { version: 'one' }, requestIdleCallback: vi.fn() }));
    const { newVersionWaiting, startServiceWorker } = await import('../src/service-worker');
    startServiceWorker();
    window.dispatchEvent(new Event('keydown'));
    const say = (version: string, time: number) => worker.dispatchEvent(new MessageEvent('message', { data: { type: 'floway-version', version, time } }));
    say('two', 2);
    say('one', 1);
    expect(newVersionWaiting()).toBe(true);
    say('one', 3);
    expect(newVersionWaiting()).toBe(false);
  });
});
