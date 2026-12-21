import { useCallback, useMemo, useState } from 'react';
import { useSearchParams, type ShouldRevalidateFunctionArgs } from 'react-router';

import {
  downloadRequestLogsExport,
  fetchRequestLogs,
  fetchRequestLogStats,
  type RequestLogsQueryParams,
} from '../api/request-logs';
import { RequestLogDrawer, type RequestLogDrawerTab } from '../components/requests/request-log-drawer';
import { RequestLogsStatsBar } from '../components/requests/request-logs-stats';
import {
  REQUEST_LOG_PAGE_SIZES,
  RequestLogsTable,
  type RequestLogPageSize,
} from '../components/requests/request-logs-table';
import {
  RequestLogsToolbar,
  type RequestLogRangePreset,
  type RequestLogsFilterState,
  type RequestLogStatusFilter,
} from '../components/requests/request-logs-toolbar';
import { useTranslation } from '../i18n/translation';
import type { Route } from './+types/dashboard-monitor-requests';
import { dashboardWorkspaceHandle } from './dashboard-route-handle';
import { requireDashboardSession } from './guards';
import {
  MILLISECONDS_PER_DAY,
  type RequestLogFilterFacets,
  type RequestLogListItem,
  type RequestLogOperation,
  type RequestLogStats,
} from '@floway-dev/gateway-contracts';
import { useEntryRewrite, useMediaQuery } from '@floway-dev/web-lib';
import {
  OutcomeMessageBar,
  PageHeader,
  Panel,
  PANEL_STACK_CLASS,
  ResourceListActions,
  useOutcomeToasts,
} from '@floway-dev/web-ui';

export const handle = dashboardWorkspaceHandle;

const DEFAULT_PAGE_SIZE: RequestLogPageSize = 50;
const HOUR_MS = 60 * 60 * 1000;

const parseRangePreset = (raw: string | null): RequestLogRangePreset => {
  if (raw === '1h' || raw === '24h' || raw === '7d' || raw === '30d' || raw === 'all') return raw;
  return '24h';
};

const parseStatusFilter = (search: URLSearchParams): RequestLogStatusFilter => {
  if (search.get('outcome') === 'ok') return 'ok';
  if (search.get('failures') === 'true') return 'failures';
  return 'all';
};

const parsePage = (raw: string | null): number => {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 ? n : 1;
};

const parsePageSize = (raw: string | null): RequestLogPageSize => {
  const n = Number(raw);
  return (REQUEST_LOG_PAGE_SIZES as readonly number[]).includes(n) ? (n as RequestLogPageSize) : DEFAULT_PAGE_SIZE;
};

const parseFilters = (search: URLSearchParams): RequestLogsFilterState => ({
  view: search.get('view') === 'self' ? 'self' : 'all',
  range: parseRangePreset(search.get('range')),
  userId: search.get('user') ?? '',
  keyId: search.get('key') ?? '',
  upstreamId: search.get('upstream') ?? '',
  operation: search.get('op') ?? '',
  q: search.get('q') ?? '',
  statusFilter: parseStatusFilter(search),
});

const serializeFilters = (
  filters: RequestLogsFilterState,
  opts: {
    recordId?: string | null;
    tab?: RequestLogDrawerTab;
    page?: number;
    pageSize?: RequestLogPageSize;
  } = {},
): URLSearchParams => {
  const next = new URLSearchParams();
  if (filters.view === 'self') next.set('view', 'self');
  if (filters.range !== '24h') next.set('range', filters.range);
  if (filters.userId) next.set('user', filters.userId);
  if (filters.keyId) next.set('key', filters.keyId);
  if (filters.upstreamId) next.set('upstream', filters.upstreamId);
  if (filters.operation) next.set('op', filters.operation);
  if (filters.q) next.set('q', filters.q);
  if (filters.statusFilter === 'ok') next.set('outcome', 'ok');
  else if (filters.statusFilter === 'failures') next.set('failures', 'true');
  if (opts.page !== undefined && opts.page > 1) next.set('page', String(opts.page));
  if (opts.pageSize !== undefined && opts.pageSize !== DEFAULT_PAGE_SIZE) next.set('limit', String(opts.pageSize));
  if (opts.recordId) {
    next.set('record', opts.recordId);
    if (opts.tab === 'payload') next.set('tab', 'payload');
  }
  return next;
};

const rangeWindowMs = (range: RequestLogRangePreset, nowMs: number): { start_ms?: number; end_ms?: number } => {
  if (range === 'all') return {};
  const span = range === '1h'
    ? HOUR_MS
    : range === '24h'
      ? MILLISECONDS_PER_DAY
      : range === '7d'
        ? 7 * MILLISECONDS_PER_DAY
        : 30 * MILLISECONDS_PER_DAY;
  return { start_ms: nowMs - span, end_ms: nowMs };
};

const buildApiQuery = (
  filters: RequestLogsFilterState,
  nowMs: number,
  extra: Partial<RequestLogsQueryParams> = {},
): RequestLogsQueryParams => {
  const window = rangeWindowMs(filters.range, nowMs);
  const parsedUserId = filters.userId ? Number(filters.userId) : undefined;
  return {
    view: filters.view,
    ...window,
    ...(parsedUserId !== undefined && Number.isInteger(parsedUserId) && parsedUserId > 0 ? { user_id: parsedUserId } : {}),
    ...(filters.keyId ? { key_id: filters.keyId } : {}),
    ...(filters.upstreamId ? { upstream_id: filters.upstreamId } : {}),
    ...(filters.operation ? { operation: filters.operation as RequestLogOperation } : {}),
    ...(filters.q ? { q: filters.q } : {}),
    ...(filters.statusFilter === 'ok' ? { outcome: 'ok' } : {}),
    ...(filters.statusFilter === 'failures' ? { failures: true } : {}),
    ...extra,
  };
};

interface LoaderData {
  records: RequestLogListItem[];
  page: number;
  pageSize: RequestLogPageSize;
  hasMore: boolean;
  canViewAll: boolean;
  isAdmin: boolean;
  userExportEnabled: boolean;
  facets: RequestLogFilterFacets | undefined;
  stats: RequestLogStats | null;
  error: string | null;
  loadedAt: number;
}

// Selecting a record (`?record=...`) or flipping pages (`?page=...&limit=...`)
// does not change filter totals; skip re-running `clientLoader` so stats are not
// recomputed across millions of rows on every page turn.
export const shouldRevalidate = ({
  currentUrl,
  defaultShouldRevalidate,
  nextUrl,
}: ShouldRevalidateFunctionArgs): boolean => {
  if (currentUrl.pathname !== nextUrl.pathname) return defaultShouldRevalidate;
  const keys = ['view', 'range', 'user', 'key', 'upstream', 'op', 'q', 'outcome', 'failures'] as const;
  for (const key of keys) {
    if ((currentUrl.searchParams.get(key) ?? '') !== (nextUrl.searchParams.get(key) ?? '')) {
      return defaultShouldRevalidate;
    }
  }
  return false;
};

export async function clientLoader({ request }: Route.ClientLoaderArgs): Promise<LoaderData> {
  requireDashboardSession();
  const url = new URL(request.url);
  const filters = parseFilters(url.searchParams);
  const page = parsePage(url.searchParams.get('page'));
  const pageSize = parsePageSize(url.searchParams.get('limit'));
  const nowMs = Date.now();
  const baseQuery = buildApiQuery(filters, nowMs);
  const [listResult, statsResult] = await Promise.all([
    fetchRequestLogs({ ...baseQuery, page, limit: pageSize, include_facets: true }, request.signal),
    fetchRequestLogStats(baseQuery, request.signal),
  ]);
  return {
    records: listResult.data?.records ?? [],
    page,
    pageSize,
    hasMore: listResult.data?.hasMore ?? false,
    canViewAll: listResult.data?.canViewAll ?? false,
    isAdmin: listResult.data?.isAdmin ?? false,
    userExportEnabled: listResult.data?.userExportEnabled ?? true,
    facets: listResult.data?.facets,
    stats: statsResult.data ?? null,
    error: listResult.error?.message ?? statsResult.error?.message ?? null,
    loadedAt: nowMs,
  };
}

export default function DashboardMonitorRequests({ loaderData }: Route.ComponentProps) {
  const { t } = useTranslation();
  const toasts = useOutcomeToasts();
  const [searchParams, setSearchParams] = useSearchParams();
  const rewrite = useEntryRewrite();
  const filters = useMemo(() => parseFilters(searchParams), [searchParams]);
  const selectedRecordId = searchParams.get('record');
  const drawerTab: RequestLogDrawerTab = searchParams.get('tab') === 'payload' ? 'payload' : 'overview';

  const [state, setState] = useState<{
    source: LoaderData;
    records: RequestLogListItem[];
    page: number;
    pageSize: RequestLogPageSize;
    hasMore: boolean;
    stats: RequestLogStats | null;
    facets: RequestLogFilterFacets | undefined;
    error: string | null;
    loadedAt: number;
  }>(() => ({
    source: loaderData,
    records: loaderData.records,
    page: loaderData.page,
    pageSize: loaderData.pageSize,
    hasMore: loaderData.hasMore,
    stats: loaderData.stats,
    facets: loaderData.facets,
    error: loaderData.error,
    loadedAt: loaderData.loadedAt,
  }));

  if (state.source !== loaderData) {
    setState({
      source: loaderData,
      records: loaderData.records,
      page: loaderData.page,
      pageSize: loaderData.pageSize,
      hasMore: loaderData.hasMore,
      stats: loaderData.stats,
      facets: loaderData.facets,
      error: loaderData.error,
      loadedAt: loaderData.loadedAt,
    });
  }

  const [refreshing, setRefreshing] = useState(false);
  const [loadingPage, setLoadingPage] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [sensitiveVisible, setSensitiveVisible] = useState(true);
  const [drawerExpanded, setDrawerExpanded] = useState(false);
  const narrow = useMediaQuery('(max-width: 900px)');

  const effectiveView: 'all' | 'self' = loaderData.canViewAll ? filters.view : 'self';
  const effectiveFilters = useMemo<RequestLogsFilterState>(
    () => ({ ...filters, view: effectiveView }),
    [effectiveView, filters],
  );

  const bottomDocked = !narrow && selectedRecordId !== null;
  const effectiveDrawerExpanded = bottomDocked && drawerExpanded;

  const updateFilters = useCallback((patch: Partial<RequestLogsFilterState>) => {
    const next = { ...effectiveFilters, ...patch };
    setSearchParams(serializeFilters(next, { page: 1, pageSize: state.pageSize }), rewrite);
  }, [effectiveFilters, rewrite, setSearchParams, state.pageSize]);

  const resetFilters = useCallback(() => {
    setSearchParams(serializeFilters({
      view: effectiveView,
      range: '24h',
      userId: '',
      keyId: '',
      upstreamId: '',
      operation: '',
      q: '',
      statusFilter: 'all',
    }, { page: 1, pageSize: state.pageSize }), rewrite);
  }, [effectiveView, rewrite, setSearchParams, state.pageSize]);

  const selectRecord = useCallback((id: string | null, tab: RequestLogDrawerTab = 'overview') => {
    setSearchParams(serializeFilters(effectiveFilters, {
      recordId: id,
      tab,
      page: state.page,
      pageSize: state.pageSize,
    }), rewrite);
  }, [effectiveFilters, rewrite, setSearchParams, state.page, state.pageSize]);

  const handleRefresh = useCallback(async () => {
    if (refreshing) return;
    setRefreshing(true);
    const nowMs = Date.now();
    const baseQuery = buildApiQuery(effectiveFilters, nowMs);
    const [listResult, statsResult] = await Promise.all([
      fetchRequestLogs({ ...baseQuery, page: state.page, limit: state.pageSize, include_facets: true }),
      fetchRequestLogStats(baseQuery),
    ]);
    setRefreshing(false);
    setState(current => ({
      ...current,
      records: listResult.data?.records ?? current.records,
      hasMore: listResult.data?.hasMore ?? current.hasMore,
      facets: listResult.data?.facets ?? current.facets,
      stats: statsResult.data ?? current.stats,
      error: listResult.error?.message ?? statsResult.error?.message ?? null,
      loadedAt: nowMs,
    }));
  }, [effectiveFilters, refreshing, state.page, state.pageSize]);

  const loadPage = useCallback(async (targetPage: number, targetPageSize: RequestLogPageSize) => {
    if (loadingPage) return;
    setLoadingPage(true);
    setSearchParams(serializeFilters(effectiveFilters, {
      page: targetPage,
      pageSize: targetPageSize,
    }), rewrite);
    const baseQuery = buildApiQuery(effectiveFilters, state.loadedAt, {
      page: targetPage,
      limit: targetPageSize,
    });
    const result = await fetchRequestLogs(baseQuery);
    setLoadingPage(false);
    if (result.error) {
      setState(current => ({ ...current, error: result.error.message }));
      return;
    }
    setState(current => ({
      ...current,
      records: result.data.records,
      page: targetPage,
      pageSize: targetPageSize,
      hasMore: result.data.hasMore,
      error: null,
    }));
  }, [effectiveFilters, loadingPage, rewrite, setSearchParams, state.loadedAt]);

  const handlePageChange = useCallback((nextPage: number) => {
    void loadPage(Math.max(1, nextPage), state.pageSize);
  }, [loadPage, state.pageSize]);

  const handlePageSizeChange = useCallback((nextPageSize: RequestLogPageSize) => {
    void loadPage(1, nextPageSize);
  }, [loadPage]);

  const handleExport = useCallback(async () => {
    if (exporting) return;
    setExporting(true);
    try {
      await downloadRequestLogsExport(buildApiQuery(effectiveFilters, Date.now()));
    } catch (error) {
      toasts.fail(error instanceof Error ? error.message : t('requests.exportFailed'));
    } finally {
      setExporting(false);
    }
  }, [effectiveFilters, exporting, t, toasts]);

  const hasActiveFilters =
    effectiveFilters.userId !== ''
    || effectiveFilters.keyId !== ''
    || effectiveFilters.upstreamId !== ''
    || effectiveFilters.operation !== ''
    || effectiveFilters.q !== ''
    || effectiveFilters.statusFilter !== 'all';

  return (
    <section className={narrow ? 'dashboard-page' : 'flex flex-col h-full min-h-0 gap-3'}>
      <PageHeader
        actions={
          <ResourceListActions
            appearance="subtle"
            onRefresh={() => void handleRefresh()}
            refreshLabel={t('requests.logs.actions.refresh')}
            refreshing={refreshing}
          />
        }
        title={t('requests.title')}
      />

      <div className={effectiveDrawerExpanded ? 'hidden' : narrow ? 'flex flex-col gap-3 min-w-0' : 'flex-1 min-h-0 overflow-y-auto flex flex-col gap-3 min-w-0'}>
        {state.error && (
          <OutcomeMessageBar onDismiss={() => setState(current => ({ ...current, error: null }))}>
            {state.error}
          </OutcomeMessageBar>
        )}

        <Panel className={`${PANEL_STACK_CLASS} min-w-0 flex-none`}>
          <RequestLogsToolbar
            canExport={loaderData.isAdmin || loaderData.userExportEnabled}
            canViewAll={loaderData.canViewAll}
            exporting={exporting}
            facets={state.facets}
            filters={effectiveFilters}
            isAdmin={loaderData.isAdmin}
            onChange={updateFilters}
            onExport={() => void handleExport()}
            onReset={resetFilters}
            onToggleSensitive={() => setSensitiveVisible(value => !value)}
            sensitiveVisible={sensitiveVisible}
          />

          <RequestLogsStatsBar
            loading={refreshing}
            sensitiveVisible={sensitiveVisible}
            stats={state.stats}
          />
        </Panel>

        <Panel className="!block overflow-hidden min-w-0 flex-none" padding="flush">
          <RequestLogsTable
            hasActiveFilters={hasActiveFilters}
            hasMore={state.hasMore}
            loadingPage={loadingPage}
            onOpenPayload={id => selectRecord(id, 'payload')}
            onPageChange={handlePageChange}
            onPageSizeChange={handlePageSizeChange}
            onSelect={id => selectRecord(id, 'overview')}
            page={state.page}
            pageSize={state.pageSize}
            records={state.records}
            selectedId={selectedRecordId}
            sensitiveVisible={sensitiveVisible}
            showUpstreamColumn={loaderData.isAdmin}
            showUserColumn={effectiveView === 'all' && loaderData.canViewAll}
            totalCount={state.stats?.totalRequests ?? null}
          />
        </Panel>
      </div>

      <RequestLogDrawer
        expanded={effectiveDrawerExpanded}
        onClose={() => {
          setDrawerExpanded(false);
          selectRecord(null);
        }}
        onTabChange={nextTab => selectRecord(selectedRecordId, nextTab)}
        onToggleExpand={() => setDrawerExpanded(value => !value)}
        recordId={selectedRecordId}
        tab={drawerTab}
      />
    </section>
  );
}
