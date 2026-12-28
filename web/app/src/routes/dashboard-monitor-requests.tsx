import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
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
import { loadPage } from '../page-data';
import { ensureUpstreamKindsResolved } from '../upstreams';
import { usePageData } from '../use-page-data';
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
const DETAIL_HEIGHT_STORAGE_KEY = 'floway.requests.detailHeightPercent';
const DEFAULT_DETAIL_HEIGHT_PERCENT = 48;
const MIN_DETAIL_HEIGHT_PERCENT = 20;
const MAX_DETAIL_HEIGHT_PERCENT = 85;
const MIN_DETAIL_HEIGHT_PX = 220;
const MIN_LIST_HEIGHT_PX = 140;

const clampDetailHeightPercent = (value: number): number =>
  Math.min(MAX_DETAIL_HEIGHT_PERCENT, Math.max(MIN_DETAIL_HEIGHT_PERCENT, Math.round(value * 10) / 10));

const readStoredDetailHeightPercent = (): number => {
  if (typeof window === 'undefined') return DEFAULT_DETAIL_HEIGHT_PERCENT;
  try {
    const raw = window.localStorage.getItem(DETAIL_HEIGHT_STORAGE_KEY);
    if (raw === null) return DEFAULT_DETAIL_HEIGHT_PERCENT;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? clampDetailHeightPercent(parsed) : DEFAULT_DETAIL_HEIGHT_PERCENT;
  } catch {
    return DEFAULT_DETAIL_HEIGHT_PERCENT;
  }
};

const writeStoredDetailHeightPercent = (value: number): void => {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DETAIL_HEIGHT_STORAGE_KEY, String(clampDetailHeightPercent(value)));
  } catch {
    // Ignore storage quota or private-mode errors.
  }
};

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

const ensureRecordKindsResolved = (records: readonly RequestLogListItem[]): Promise<void> =>
  ensureUpstreamKindsResolved(records.flatMap(record => (record.upstream ? [record.upstream.kind] : [])));

const fetchResolvedRequestLogs: typeof fetchRequestLogs = async query => {
  const result = await fetchRequestLogs(query);
  if (result.data) await ensureRecordKindsResolved(result.data.records);
  return result;
};

const loadPageData = async (baseQuery: ReturnType<typeof buildApiQuery>, page: number, pageSize: RequestLogPageSize, nowMs: number): Promise<LoaderData> => {
  const [listResult, statsResult] = await Promise.all([
    fetchResolvedRequestLogs({ ...baseQuery, page, limit: pageSize, include_facets: true }),
    fetchRequestLogStats(baseQuery),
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
};

export async function clientLoader({ request }: Route.ClientLoaderArgs): Promise<LoaderData> {
  requireDashboardSession();
  const url = new URL(request.url);
  const filters = parseFilters(url.searchParams);
  const page = parsePage(url.searchParams.get('page'));
  const pageSize = parsePageSize(url.searchParams.get('limit'));
  const nowMs = Date.now();
  const baseQuery = buildApiQuery(filters, nowMs);
  const data = await loadPage(request, () => loadPageData(baseQuery, page, pageSize, nowMs), { stored: true });
  // Kept data may be from a visit whose plugins this page load has not loaded.
  await ensureRecordKindsResolved(data.records);
  return data;
}

export default function DashboardMonitorRequests({ loaderData: shownData }: Route.ComponentProps) {
  const loaderData = usePageData(shownData);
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
  const [detailHeightPercent, setDetailHeightPercent] = useState<number>(readStoredDetailHeightPercent);
  const [resizingDrawer, setResizingDrawer] = useState(false);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const resizeCleanupRef = useRef<(() => void) | null>(null);
  const narrow = useMediaQuery('(max-width: 900px)');

  useEffect(() => () => {
    resizeCleanupRef.current?.();
  }, []);

  const effectiveView: 'all' | 'self' = loaderData.canViewAll ? filters.view : 'self';
  const effectiveFilters = useMemo<RequestLogsFilterState>(
    () => ({ ...filters, view: effectiveView }),
    [effectiveView, filters],
  );

  const bottomDocked = !narrow && selectedRecordId !== null;
  const effectiveDrawerExpanded = bottomDocked && drawerExpanded;

  const updateDetailHeightPercent = useCallback((nextPercent: number) => {
    const clamped = clampDetailHeightPercent(nextPercent);
    setDetailHeightPercent(clamped);
    writeStoredDetailHeightPercent(clamped);
  }, []);

  const handleResizePointerDown = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const container = splitContainerRef.current;
    if (!container) return;
    const containerHeight = container.getBoundingClientRect().height;
    if (containerHeight <= 0) return;

    event.preventDefault();
    resizeCleanupRef.current?.();

    const startY = event.clientY;
    const maxHeightPx = Math.max(MIN_DETAIL_HEIGHT_PX, containerHeight - MIN_LIST_HEIGHT_PX);
    const startHeightPx = Math.min(
      maxHeightPx,
      Math.max(MIN_DETAIL_HEIGHT_PX, (detailHeightPercent / 100) * containerHeight),
    );
    let latestPercent = detailHeightPercent;

    const prevCursor = document.body.style.cursor;
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.cursor = 'row-resize';
    document.body.style.userSelect = 'none';
    setResizingDrawer(true);

    const onPointerMove = (moveEvent: PointerEvent) => {
      const nextHeightPx = Math.min(
        maxHeightPx,
        Math.max(MIN_DETAIL_HEIGHT_PX, startHeightPx + (startY - moveEvent.clientY)),
      );
      latestPercent = clampDetailHeightPercent((nextHeightPx / containerHeight) * 100);
      setDetailHeightPercent(latestPercent);
    };

    const cleanup = () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerEnd);
      window.removeEventListener('pointercancel', onPointerEnd);
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevUserSelect;
      setResizingDrawer(false);
      resizeCleanupRef.current = null;
    };

    const onPointerEnd = () => {
      cleanup();
      writeStoredDetailHeightPercent(latestPercent);
    };

    resizeCleanupRef.current = cleanup;
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerEnd);
    window.addEventListener('pointercancel', onPointerEnd);
  }, [detailHeightPercent]);

  const handleResizeKeyDown = useCallback((event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      updateDetailHeightPercent(detailHeightPercent + 5);
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      updateDetailHeightPercent(detailHeightPercent - 5);
    } else if (event.key === 'Home') {
      event.preventDefault();
      updateDetailHeightPercent(DEFAULT_DETAIL_HEIGHT_PERCENT);
    }
  }, [detailHeightPercent, updateDetailHeightPercent]);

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
      fetchResolvedRequestLogs({ ...baseQuery, page: state.page, limit: state.pageSize, include_facets: true }),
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
    const result = await fetchResolvedRequestLogs(baseQuery);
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
    <section className={narrow ? 'dashboard-page' : 'flex flex-col h-full min-h-0 gap-4 min-w-0'}>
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

      <div
        ref={splitContainerRef}
        className={narrow ? 'flex flex-col gap-3 min-w-0' : 'flex-1 min-h-0 flex flex-col min-w-0'}
      >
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

        {bottomDocked && !effectiveDrawerExpanded && (
          <div
            aria-label={t('requests.logs.drawer.resize')}
            aria-orientation="horizontal"
            aria-valuemax={MAX_DETAIL_HEIGHT_PERCENT}
            aria-valuemin={MIN_DETAIL_HEIGHT_PERCENT}
            aria-valuenow={Math.round(detailHeightPercent)}
            className="group winui-focus-rect rounded flex-none h-3 flex items-center justify-center cursor-row-resize select-none touch-none"
            onDoubleClick={() => updateDetailHeightPercent(DEFAULT_DETAIL_HEIGHT_PERCENT)}
            onKeyDown={handleResizeKeyDown}
            onPointerDown={handleResizePointerDown}
            role="separator"
            tabIndex={0}
            title={t('requests.logs.drawer.resize')}
          >
            <span
              className={`h-1 rounded-full transition-all ${resizingDrawer ? 'w-14 bg-[var(--colorBrandForeground1)]' : 'w-10 bg-[var(--winui-control-strong-stroke-default)] opacity-45 group-hover:w-14 group-hover:opacity-100 group-hover:bg-[var(--colorBrandForeground1)] group-focus-visible:w-14 group-focus-visible:opacity-100 group-focus-visible:bg-[var(--colorBrandForeground1)]'}`}
            />
          </div>
        )}

        <RequestLogDrawer
          dockedHeight={`clamp(${MIN_DETAIL_HEIGHT_PX}px, ${detailHeightPercent}%, calc(100% - ${MIN_LIST_HEIGHT_PX}px))`}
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
      </div>
    </section>
  );
}
