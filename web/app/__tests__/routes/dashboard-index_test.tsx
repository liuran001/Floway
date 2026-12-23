import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { createMemoryRouter, Outlet, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import DashboardIndex from '../../src/routes/dashboard-index';
import { useAuthStore } from '../../src/stores/auth-store';
import { useSiteSettingsStore } from '../../src/stores/site-settings-store';
import {
  defaultUserPreferences,
  type RequestLogListItem,
  type RequestLogStats,
} from '@floway-dev/gateway-contracts';
import { OutcomeToastProvider } from '@floway-dev/web-ui';
import { renderInApp } from '@floway-dev/web-winui/testing';

const sampleStats: RequestLogStats = {
  totalRequests: 42,
  errorRequests: 2,
  totalInputTokens: 120_000,
  totalOutputTokens: 30_000,
  totalCacheReadTokens: 45_000,
  totalCacheWriteTokens: 0,
  totalCostNanodollars: 1_250_000_000,
  totalCostUsd: '1.25',
  rpm: 4,
  tpm: 8_500,
};

const sampleRecent: RequestLogListItem[] = [
  {
    id: 'rec-overview-1',
    startedAt: 1_700_000_000_000,
    createdAt: 1_700_000_001_200,
    userId: 1,
    username: 'admin',
    keyId: 'key-1',
    keyName: 'Primary',
    keyDeleted: false,
    upstream: null,
    method: 'POST',
    path: '/v1/chat/completions',
    operation: 'chat',
    requestedModel: 'gpt-4o',
    model: 'gpt-4o',
    targetApi: null,
    isStream: true,
    status: 200,
    outcome: 'ok',
    durationMs: 1_200,
    ttftMs: 240,
    tpotUs: 15_000,
    inputTokens: 1_000,
    outputTokens: 200,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    cacheWrite1hTokens: 0,
    costUsd: '0.005',
    errorSummary: null,
    hasDump: false,
    dumpAvailable: false,
    adminMeta: null,
  },
];

beforeEach(() => {
  useSiteSettingsStore.setState({ siteName: null, announcement: null, loaded: false });
  useAuthStore.getState().primeFromLogin({
    token: 'session',
    user: {
      id: 1,
      username: 'admin',
      isAdmin: true,
      canViewPermissions: true,
      canViewUpstreams: true,
      preferences: { ...defaultUserPreferences },
    },
  });
});

afterEach(() => {
  cleanup();
  useAuthStore.getState().clear();
  vi.unstubAllGlobals();
});

describe('dashboard overview page', () => {
  it('renders announcement, KPIs, quick connect, admin system status, and navigates on recent request click', async () => {
    useSiteSettingsStore.setState({ announcement: '**Maintenance** window tonight\n- Check `status` page\n- [Docs](https://example.com)', loaded: true });
    const loaderData = {
      userId: 1,
      username: 'admin',
      isAdmin: true,
      canViewAll: true,
      stats: sampleStats,
      recent: sampleRecent,
      usage: {
        series: [],
        axes: {
          none: [],
          keyId: [],
          userId: [],
          model: [
            {
              bucket: 'all',
              group: 'gpt-4o',
              requests: 30,
              metrics: { input_tokens: '100000', output_tokens: '25000' },
              cost: '1.05',
            },
          ],
          upstream: [],
        },
        dimensionValues: { keyIds: [], userIds: [1], models: ['gpt-4o'], upstreams: [] },
        users: [{ id: 1, username: 'admin' }],
        visibleUserIds: [1],
        upstreams: [],
        keys: [],
      },
      ttftP50Ms: 240,
      activeKeysCount: 3,
      availableModelsCount: 18,
      systemStatus: {
        runtime: {
          kind: 'node' as const,
          location: 'LOCAL',
          nodeVersion: '26.15.1',
          uptimeSeconds: 7_260,
          memoryRssBytes: 128 * 1024 * 1024,
          heapUsedBytes: 42 * 1024 * 1024,
        },
        counts: {
          upstreamsTotal: 5,
          upstreamsEnabled: 4,
          usersTotal: 12,
          apiKeysActive: 9,
        },
        requestLogs: {
          enabled: true,
          retentionDays: null,
          recordIp: true,
        },
      },
      error: null,
      loadedAt: 1_700_000_005_000,
    };

    const router = createMemoryRouter([
      {
        path: '/dashboard',
        Component: () => <OutcomeToastProvider><Outlet /></OutcomeToastProvider>,
        children: [
          {
            index: true,
            Component: () => <DashboardIndex loaderData={loaderData} matches={[] as never} params={{}} />,
          },
          {
            path: 'monitor/requests',
            Component: () => <div>Requests destination</div>,
          },
        ],
      },
    ], { initialEntries: ['/dashboard'] });

    await act(async () => { renderInApp(<RouterProvider router={router} />); });

    expect(screen.getByText('Welcome back, admin')).toBeTruthy();
    expect(screen.getByText('Site announcement')).toBeTruthy();
    expect(screen.getByText('Maintenance')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Docs' }).getAttribute('href')).toBe('https://example.com');
    expect(screen.getByText('System status')).toBeTruthy();
    expect(screen.getByText('Node.js v26.15.1')).toBeTruthy();
    expect(screen.getByText('4 / 5 enabled')).toBeTruthy();
    expect(screen.getByText('Top models')).toBeTruthy();
    expect(screen.getByText('Quick connect')).toBeTruthy();

    // Clicking a recent request navigates directly to the request detail route.
    const recentTable = screen.getByRole('table', { name: 'Recent requests' });
    fireEvent.click(recentTable.querySelector('tbody tr')!);
    expect(await screen.findByText('Requests destination')).toBeTruthy();
    expect(router.state.location.search).toBe('?record=rec-overview-1');
  });

  it('hides admin system status, scope switcher, and announcement card when member has no announcement', async () => {
    const loaderData = {
      userId: 2,
      username: 'alice',
      isAdmin: false,
      canViewAll: false,
      stats: sampleStats,
      recent: [],
      usage: null,
      ttftP50Ms: null,
      activeKeysCount: 1,
      availableModelsCount: 5,
      systemStatus: null,
      error: null,
      loadedAt: 1_700_000_005_000,
    };

    const router = createMemoryRouter([
      {
        path: '/dashboard',
        Component: () => (
          <OutcomeToastProvider>
            <DashboardIndex loaderData={loaderData} matches={[] as never} params={{}} />
          </OutcomeToastProvider>
        ),
      },
    ], { initialEntries: ['/dashboard'] });

    await act(async () => { renderInApp(<RouterProvider router={router} />); });

    expect(screen.getByText('Welcome back, alice')).toBeTruthy();
    expect(screen.queryByText('System status')).toBeNull();
    expect(screen.queryByText('Site announcement')).toBeNull();
    expect(screen.queryByRole('tab', { name: 'Site-wide' })).toBeNull();
  });
});
