import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { dashboardPages } from '../src/components/sidebar/pages';
import { forgetPages } from '../src/page-data';
import { pageRequests } from '../src/page-files';
import { keepPagesReady, prefetchPage, prefetchPointedLinks } from '../src/page-prefetch';
import { useAuthStore } from '../src/stores/auth-store';
import { defaultUserPreferences } from '@floway-dev/gateway-contracts';
import { stubLocalStorage } from '@floway-dev/web-lib/testing';

const models = { data: [] };
const answers: Record<string, unknown> = { '/api/keys': [], '/api/models': models };
const requested: string[] = [];

stubLocalStorage();

beforeEach(() => {
  requested.length = 0;
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    const { pathname } = new URL(input, 'http://localhost');
    requested.push(input);
    return pathname in answers ? Response.json(answers[pathname]) : Response.json({ error: 'unavailable' }, { status: 500 });
  }));
  useAuthStore.getState().primeFromLogin({
    token: 'session',
    user: { id: 1, username: 'admin', isAdmin: true, canViewPermissions: true, canViewUpstreams: true, preferences: { ...defaultUserPreferences } },
  });
});

afterEach(() => {
  useAuthStore.getState().clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

// Fixed text, a form that reads nothing, and the plugins, whose state has to be current.
const WITHOUT_DATA = ['/dashboard/services/api-docs', '/dashboard/admin/backup-restore', '/dashboard/admin/plugins'];

it.each(dashboardPages.map(page => page.to).filter(path => !WITHOUT_DATA.includes(path)))('loads %s ahead of the visit', async path => {
  await prefetchPage(path);
  expect(requested.filter(path => path.startsWith('/api/')).length).toBeGreaterThan(0);
  // The first import of a page compiles everything it is made of.
}, 60_000);

it.each(pageRequests)('knows what the page at %s asks for', async (pattern, addresses) => {
  answers['/api/upstreams/up_1'] = { id: 'up_1', kind: 'custom', editLevel: 'full', view: true };
  const path = [...dashboardPages.map(page => page.to), '/dashboard/providers/upstreams/up_1'].find(path => new RegExp(pattern).test(path))!;
  await prefetchPage(path);
  expect(requested.toSorted()).toEqual(addresses.map(address => address.replace('$1', 'up_1')).toSorted());
}, 60_000);

it('loads a page once for the pointer and the click after it', async () => {
  document.body.innerHTML = '<a href="/dashboard/playground"><span>Playground</span></a><a href="https://example.com/">Elsewhere</a>';
  const stop = prefetchPointedLinks();
  for (const element of document.querySelectorAll('span, a')) element.dispatchEvent(new Event('pointerover', { bubbles: true }));
  await vi.waitFor(() => expect(requested.toSorted()).toEqual(['/api/keys', '/api/models']));
  stop();

  const { clientLoader } = await import('../src/routes/dashboard-playground');
  await clientLoader({ request: new Request('http://localhost/dashboard/playground') });
  expect(requested).toHaveLength(2);
});

it('loads the pages again after a change, until it is stopped', async () => {
  vi.useFakeTimers();
  const stop = keepPagesReady(['/dashboard/playground']);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(requested).toHaveLength(2);

  forgetPages();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(requested).toHaveLength(4);

  forgetPages();
  stop();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(requested).toHaveLength(4);
});

it('leaves a page alone that was loaded only minutes ago', async () => {
  vi.useFakeTimers();
  await prefetchPage('/dashboard/playground');
  expect(requested).toHaveLength(2);
  for (const [minutes, requests] of [[4, 2], [2, 4]] as const) {
    await vi.advanceTimersByTimeAsync(minutes * 60_000);
    const stop = keepPagesReady(['/dashboard/playground']);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(requested).toHaveLength(requests);
    stop();
  }
});
