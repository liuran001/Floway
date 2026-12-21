import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, Outlet, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import DashboardMonitorRequests, { shouldRevalidate } from '../../src/routes/dashboard-monitor-requests';
import type { RequestLogDetail, RequestLogListItem, RequestLogStats } from '@floway-dev/gateway-contracts';
import { OutcomeToastProvider } from '@floway-dev/web-ui';
import { renderInApp } from '@floway-dev/web-winui/testing';

vi.mock('@floway-dev/web-ui/body-editor', () => ({
  default: ({ text }: { text: string }) => <pre data-testid="body-content">{text}</pre>,
}));

const makeItem = (id: string, overrides: Partial<RequestLogListItem> = {}): RequestLogListItem => ({
  id,
  startedAt: 1_700_000_000_000,
  createdAt: 1_700_000_001_000,
  userId: 1,
  username: 'alice',
  keyId: 'key-1',
  keyName: 'Primary',
  keyDeleted: false,
  upstream: { id: 'up-1', name: 'OpenAI', kind: 'openai-compatible', hue: 210 },
  method: 'POST',
  path: `/v1/${id}`,
  operation: 'chat',
  requestedModel: 'gpt-4o',
  model: 'gpt-4o',
  targetApi: null,
  isStream: true,
  status: 200,
  outcome: 'ok',
  durationMs: 1_000,
  ttftMs: 180,
  tpotUs: 12_000,
  inputTokens: 120,
  outputTokens: 60,
  cacheReadTokens: 20,
  cacheWriteTokens: 0,
  cacheWrite1hTokens: 0,
  costUsd: '0.0005',
  errorSummary: null,
  hasDump: false,
  dumpAvailable: false,
  adminMeta: {
    clientIp: '198.51.100.7',
    runtimeLocation: 'LOCAL',
    upstreamRequestId: 'up_req_1',
  },
  ...overrides,
});

const sampleStats: RequestLogStats = {
  totalRequests: 2,
  errorRequests: 0,
  totalInputTokens: 240,
  totalOutputTokens: 120,
  totalCacheReadTokens: 40,
  totalCacheWriteTokens: 0,
  totalCostNanodollars: 1_000_000,
  totalCostUsd: '0.001',
  rpm: 2,
  tpm: 360,
};

afterEach(() => {
  vi.unstubAllGlobals();
  window.localStorage.removeItem('floway.requests.detailHeightPercent');
});

describe('requests page (per-request logs)', () => {
  it('reports loader errors without crashing', async () => {
    const loaderData = {
      records: [],
      page: 1,
      pageSize: 50 as const,
      hasMore: false,
      canViewAll: false,
      isAdmin: false,
      userExportEnabled: true,
      facets: undefined,
      stats: null,
      error: 'HTTP 500',
      loadedAt: Date.now(),
    };
    const router = createMemoryRouter([
      {
        path: '/',
        Component: () => <OutcomeToastProvider><Outlet /></OutcomeToastProvider>,
        children: [{
          index: true,
          Component: () => <DashboardMonitorRequests
            loaderData={loaderData}
            matches={[] as never}
            params={{}}
          />,
        }],
      },
    ], { initialEntries: ['/'] });

    let view!: ReturnType<typeof renderInApp>;
    await act(async () => { view = renderInApp(<RouterProvider router={router} />); });
    expect(view.queryByText('HTTP 500')).not.toBeNull();
  });

  it('skips loader revalidation when only record, page, or limit query parameters change', () => {
    const check = (from: string, to: string) => shouldRevalidate({
      currentUrl: new URL(from, 'http://localhost'),
      nextUrl: new URL(to, 'http://localhost'),
      defaultShouldRevalidate: true,
    } as never);

    expect(check('/dashboard/monitor/requests?key=k1', '/dashboard/monitor/requests?key=k1&record=r1')).toBe(false);
    expect(check('/dashboard/monitor/requests?key=k1&record=r1', '/dashboard/monitor/requests?key=k1&record=r2')).toBe(false);
    expect(check('/dashboard/monitor/requests?view=all&q=foo&failures=true&record=r1', '/dashboard/monitor/requests?view=all&q=foo&failures=true&record=r2')).toBe(false);
    expect(check('/dashboard/monitor/requests?page=1', '/dashboard/monitor/requests?page=2&limit=100')).toBe(false);
    expect(check('/dashboard/monitor/requests?key=k1&record=r1', '/dashboard/monitor/requests?key=k2&record=r1')).toBe(true);
    expect(check('/dashboard/monitor/requests?q=foo', '/dashboard/monitor/requests?q=bar')).toBe(true);
    expect(check('/dashboard/monitor/requests', '/dashboard/monitor/requests?failures=true')).toBe(true);
    expect(check('/dashboard/monitor/requests', '/dashboard/monitor/requests?outcome=ok')).toBe(true);
    expect(check('/dashboard/monitor/requests', '/dashboard/monitor/usage')).toBe(true);
  });

  it('fetches request detail on row click without re-running the loader', async () => {
    const fetchedUrls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, 'http://localhost');
      fetchedUrls.push(url.pathname);
      if (url.pathname === '/api/request-logs/rec-1') {
        const detail: RequestLogDetail = { ...makeItem('rec-1'), usageDetail: null };
        return Response.json(detail);
      }
      throw new Error(`Unexpected fetch: ${url.pathname}`);
    }));

    const loaderRuns = vi.fn(() => ({
      records: [makeItem('rec-1'), makeItem('rec-2')],
      page: 1,
      pageSize: 50 as const,
      hasMore: true,
      canViewAll: true,
      isAdmin: true,
      userExportEnabled: true,
      facets: {
        users: [{ id: 1, username: 'alice' }],
        keys: [{ id: 'key-1', name: 'Primary', userId: 1, deleted: false }],
        upstreams: [{ id: 'up-1', name: 'OpenAI', hue: 210 }],
      },
      stats: { ...sampleStats, totalRequests: 120 },
      error: null,
      loadedAt: 1_700_000_005_000,
    }));

    const router = createMemoryRouter([
      {
        path: '/dashboard/monitor/requests',
        loader: loaderRuns,
        shouldRevalidate,
        Component: () => (
          <OutcomeToastProvider>
            <DashboardMonitorRequests
              loaderData={loaderRuns.mock.results.at(-1)?.value as never}
              matches={[] as never}
              params={{}}
            />
          </OutcomeToastProvider>
        ),
      },
    ], { initialEntries: ['/dashboard/monitor/requests'] });

    await act(async () => { renderInApp(<RouterProvider router={router} />); });
    expect(loaderRuns).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByText('/v1/rec-1'));
    await waitFor(() => expect(screen.getByText('198.51.100.7')).toBeTruthy());
    expect(loaderRuns).toHaveBeenCalledTimes(1);
    expect(fetchedUrls).toEqual(['/api/request-logs/rec-1']);

    // Wide-screen bottom-docked panel keeps the table visible, highlights the selected row,
    // supports drag/keyboard resizing, and supports Expand / Restore / Close without blocking row switches.
    const table = screen.getByRole('table', { name: 'Recorded requests' });
    const selectedRow = table.querySelector('tbody tr');
    expect(selectedRow?.getAttribute('aria-selected')).toBe('true');

    const separator = screen.getByRole('separator', { name: 'Drag to resize details panel (double-click to reset)' });
    expect(separator.getAttribute('aria-valuenow')).toBe('48');

    const splitContainer = separator.parentElement as HTMLElement;
    vi.spyOn(splitContainer, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 1200,
      bottom: 1000,
      width: 1200,
      height: 1000,
      toJSON: () => ({}),
    });
    fireEvent.pointerDown(separator, { button: 0, clientY: 520 });
    fireEvent(window, new MouseEvent('pointermove', { clientY: 400 }));
    fireEvent(window, new MouseEvent('pointerup', { clientY: 400 }));
    expect(separator.getAttribute('aria-valuenow')).toBe('60');
    expect(window.localStorage.getItem('floway.requests.detailHeightPercent')).toBe('60');

    fireEvent.keyDown(separator, { key: 'ArrowUp' });
    expect(separator.getAttribute('aria-valuenow')).toBe('65');
    fireEvent.doubleClick(separator);
    expect(separator.getAttribute('aria-valuenow')).toBe('48');

    const expandButton = screen.getByRole('button', { name: 'Expand' });
    fireEvent.click(expandButton);
    expect(screen.queryByRole('separator')).toBeNull();
    expect(screen.getByRole('button', { name: 'Restore' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Restore' }));
    expect(screen.getByRole('separator')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Expand' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close request details' }));
    expect(screen.queryByRole('complementary', { name: 'Request details' })).toBeNull();
  });

  it('hides upstream column and upstream filter for non-admin users and shows succeeded/failed quick tabs', async () => {
    const loaderData = {
      records: [makeItem('rec-1', { upstream: null, adminMeta: null })],
      page: 1,
      pageSize: 50 as const,
      hasMore: false,
      canViewAll: false,
      isAdmin: false,
      userExportEnabled: true,
      facets: {
        users: [{ id: 1, username: 'alice' }],
        keys: [{ id: 'key-1', name: 'Primary', userId: 1, deleted: false }],
        upstreams: [],
      },
      stats: sampleStats,
      error: null,
      loadedAt: 1_700_000_005_000,
    };
    const router = createMemoryRouter([
      {
        path: '/',
        Component: () => <OutcomeToastProvider><Outlet /></OutcomeToastProvider>,
        children: [{
          index: true,
          Component: () => <DashboardMonitorRequests
            loaderData={loaderData}
            matches={[] as never}
            params={{}}
          />,
        }],
      },
    ], { initialEntries: ['/'] });

    await act(async () => { renderInApp(<RouterProvider router={router} />); });
    expect(screen.queryByRole('columnheader', { name: 'Upstream' })).toBeNull();
    expect(screen.queryByRole('tab', { name: 'Succeeded only' })).not.toBeNull();
    expect(screen.queryByRole('tab', { name: 'Failures only' })).not.toBeNull();
  });

  it('opens the drawer directly on the captured payload tab when clicking the Captured button', async () => {
    const fetchedUrls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, 'http://localhost');
      fetchedUrls.push(url.pathname);
      if (url.pathname === '/api/request-logs/rec-dump') {
        const detail: RequestLogDetail = {
          ...makeItem('rec-dump', { hasDump: true, dumpAvailable: true }),
          usageDetail: null,
        };
        return Response.json(detail);
      }
      if (url.pathname === '/api/dump/keys/key-1/records/rec-dump') {
        return Response.json({
          meta: {
            id: 'rec-dump',
            startedAt: 1_700_000_000_000,
            completedAt: 1_700_000_001_000,
            method: 'POST',
            path: '/v1/rec-dump',
            status: 200,
            model: 'gpt-4o',
            inputTokens: 120,
            outputTokens: 60,
            requestBytes: 17,
            responseBytes: 11,
            durationMs: 1_000,
            ttftMs: 180,
            error: null,
            upstream: null,
            targetApi: null,
          },
          request: {
            method: 'POST',
            path: '/v1/rec-dump',
            headers: [['content-type', 'application/json']],
            body: { encoding: 'utf8', data: '{"hello":"world"}' },
          },
          response: {
            status: 200,
            headers: [['content-type', 'application/json']],
            body: { type: 'bytes', body: { encoding: 'utf8', data: '{"ok":true}' } },
          },
        });
      }
      throw new Error(`Unexpected fetch: ${url.pathname}`);
    }));

    const loaderData = {
      records: [makeItem('rec-dump', { hasDump: true, dumpAvailable: true })],
      page: 1,
      pageSize: 50 as const,
      hasMore: false,
      canViewAll: false,
      isAdmin: false,
      userExportEnabled: true,
      facets: undefined,
      stats: sampleStats,
      error: null,
      loadedAt: 1_700_000_005_000,
    };
    const router = createMemoryRouter([
      {
        path: '/dashboard/monitor/requests',
        shouldRevalidate,
        Component: () => (
          <OutcomeToastProvider>
            <DashboardMonitorRequests
              loaderData={loaderData}
              matches={[] as never}
              params={{}}
            />
          </OutcomeToastProvider>
        ),
      },
    ], { initialEntries: ['/dashboard/monitor/requests'] });

    await act(async () => { renderInApp(<RouterProvider router={router} />); });
    fireEvent.click(screen.getByRole('button', { name: 'Body' }));
    await waitFor(() => expect(fetchedUrls).toContain('/api/dump/keys/key-1/records/rec-dump'));
    expect(screen.getByRole('tab', { name: 'Captured payload' }).getAttribute('aria-selected')).toBe('true');
  });
});
