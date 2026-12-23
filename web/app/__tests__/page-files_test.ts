import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { pageFilesOf, withPageFiles, type ManifestRoute } from '../page-files-script';
import { authFetch } from '../src/api/auth-fetch';
import { preloadPagesWhenIdle, startPage } from '../src/page-files';
import { normalizeLanguage } from '@floway-dev/web-i18n';
import { stubLocalStorage } from '@floway-dev/web-lib/testing';

const route = (id: string, parentId: string | undefined, path: string | undefined, imports: string[] = []): ManifestRoute =>
  ({ id, parentId, path, module: `/assets/${id}.js`, imports: ['/assets/react.js', ...imports] });
const routes: Record<string, ManifestRoute> = Object.fromEntries([
  route('root', undefined, ''),
  route('home', 'root', undefined, ['/assets/input.js']),
  route('oauth', 'root', 'oauth/:provider'),
  route('shell', 'root', 'dashboard', ['/assets/drawer.js']),
  route('overview', 'shell', undefined, ['/assets/charts.js']),
  route('keys', 'shell', 'services/api-keys'),
  route('key-list', 'keys', undefined),
  route('key', 'keys', ':keyId', ['/assets/charts.js']),
  route('missing', 'shell', '*'),
].map(entry => [entry.id, entry]));
const table = pageFilesOf(routes, { 'en': '/assets/en.js', 'zh-Hans': '/assets/zh.js' }, new Set(['/assets/root.js', '/assets/react.js']), 'build1');

const filesAt = (path: string): string[] =>
  table.pages.filter(([pattern]) => new RegExp(pattern).test(path)).flatMap(([, files]) => files.map(index => table.files[index]!));
const requested = (): (string | null)[] =>
  [...document.querySelectorAll('link[rel="modulepreload"]')].map(link => link.getAttribute('href'));

describe('page files', () => {
  stubLocalStorage();
  const fetched = vi.fn(async (path: string, _init: RequestInit) => new Response(path));
  beforeEach(() => {
    document.head.innerHTML = '';
    fetched.mockClear();
    vi.stubGlobal('fetch', fetched);
  });
  afterEach(() => {
    delete window.__flowayPageFiles;
    delete window.__flowayEarlyRequests;
    window.history.replaceState(null, '', '/');
    vi.unstubAllGlobals();
  });

  const open = (path: string, language = 'en-US'): (string | null)[] => {
    window.history.replaceState(null, '', path);
    vi.stubGlobal('navigator', { language });
    startPage(table);
    return requested();
  };

  it('names for each path what its routes import beyond the shell', () => {
    expect(filesAt('/')).toEqual(['/assets/home.js', '/assets/input.js']);
    expect(filesAt('/oauth/github')).toEqual(['/assets/oauth.js']);
    expect(filesAt('/dashboard')).toEqual(['/assets/shell.js', '/assets/drawer.js', '/assets/overview.js', '/assets/charts.js']);
    expect(filesAt('/dashboard/services/api-keys')).toEqual(['/assets/shell.js', '/assets/drawer.js', '/assets/keys.js', '/assets/key-list.js']);
    expect(filesAt('/dashboard/services/api-keys/k1')).toEqual(['/assets/shell.js', '/assets/drawer.js', '/assets/keys.js', '/assets/key.js', '/assets/charts.js']);
    expect(filesAt('/dashboard/nowhere')).toEqual([]);
  });

  it('asks for the page the visitor ends up on', () => {
    expect(open('/dashboard')).toEqual(['/assets/home.js', '/assets/input.js', '/assets/en.js']);
    document.head.innerHTML = '';
    localStorage.setItem('floway-token', 'token');
    expect(open('/')).toEqual([...filesAt('/dashboard'), '/assets/en.js']);
    document.head.innerHTML = '';
    expect(open('/dashboard/services/api-keys/')).toEqual([...filesAt('/dashboard/services/api-keys'), '/assets/en.js']);
  });

  it('asks for the locale of the browser and of the remembered account', () => {
    for (const language of ['en-US', 'zh-CN', 'zh', 'zh-TW', 'fr-FR', 'zhx']) {
      document.head.innerHTML = '';
      const expected = normalizeLanguage(language) === 'zh-Hans' ? '/assets/zh.js' : '/assets/en.js';
      expect(open('/', language).at(-1), language).toBe(expected);
    }
    document.head.innerHTML = '';
    localStorage.setItem('floway-session', JSON.stringify({ token: 'token', user: { preferences: { language: 'zh-Hans' } } }));
    expect(open('/').slice(-2)).toEqual(['/assets/en.js', '/assets/zh.js']);
  });

  it('hands each early answer to the first request for it', async () => {
    localStorage.setItem('floway-token', 'token');
    open('/dashboard');
    expect(fetched.mock.calls).toEqual(['/api/site-settings', '/auth/me'].map(path => [path, { headers: { 'x-floway-session': 'token' } }]));

    expect(await (await authFetch('/auth/me', { method: 'GET' })).text()).toBe('/auth/me');
    expect(fetched).toHaveBeenCalledTimes(2);
    await authFetch('/auth/me', { method: 'GET' });
    expect(fetched).toHaveBeenCalledTimes(3);
    await authFetch('/api/site-settings', { method: 'PUT' });
    expect(fetched).toHaveBeenCalledTimes(4);

    localStorage.setItem('floway-token', 'other');
    await authFetch('/api/site-settings');
    expect(fetched).toHaveBeenCalledTimes(5);
  });

  it('asks early for the data of a page that keeps none', () => {
    localStorage.setItem('floway-token', 'token');
    open('/dashboard/providers/upstreams/up%2F1');
    expect(fetched.mock.calls.map(([path]) => path)).toEqual([
      '/api/site-settings', '/auth/me', '/api/upstreams/up%2F1', '/api/runtime-info', '/api/proxy-options?upstream_id=up%2F1',
    ]);
  });

  it('fetches every other page once the browser is idle', () => {
    localStorage.setItem('floway-token', 'token');
    open('/dashboard');
    vi.stubGlobal('requestIdleCallback', (run: () => void) => run());
    preloadPagesWhenIdle();
    expect(requested().toSorted()).toEqual(table.files.filter(file => file !== '/assets/zh.js').toSorted());
  });

  it('leaves the rest alone where data is to be saved', () => {
    open('/');
    const before = requested();
    vi.stubGlobal('navigator', { language: 'en', connection: { saveData: true } });
    vi.stubGlobal('requestIdleCallback', (run: () => void) => run());
    preloadPagesWhenIdle();
    expect(requested()).toEqual(before);
  });

  it('writes a script into the document that runs on its own', () => {
    const html = withPageFiles('<html><head><meta charSet="utf-8"/><title>Floway</title></head></html>', table);
    const script = /<meta charSet="utf-8"\/><script>(.*?)<\/script><title>/s.exec(html)![1]!;
    const ran = vi.fn();
    vi.stubGlobal('navigator', { language: 'en-US' });
    // eslint-disable-next-line no-new-func -- the point is that it needs no module around it
    new Function('document', script)(new Proxy(document, {
      get: (target, name) => name === 'currentScript' ? { remove: ran } : name === 'createElement' ? target.createElement.bind(target) : Reflect.get(target, name, target),
    }));
    expect(requested()).toEqual(['/assets/home.js', '/assets/input.js', '/assets/en.js']);
    expect(ran).toHaveBeenCalledOnce();
    expect(() => withPageFiles('<html></html>', table)).toThrow('exactly one');
  });
});
