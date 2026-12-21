import { useCallback, useMemo, useState } from 'react';

import { api, callApi } from '../api/client';
import { fetchRequestLogs, fetchRequestLogStats } from '../api/request-logs';
import { getSiteSettings, getSystemStatus, type SystemStatus } from '../api/site-settings';
import { dashboardFixedRangeQuery, type DashboardPreset } from '../components/monitoring/dashboard-time';
import { OverviewAnnouncementCard } from '../components/overview/announcement-card';
import { OverviewQuickConnectCard } from '../components/overview/quick-connect-card';
import { OverviewRecentRequestsCard } from '../components/overview/recent-requests-card';
import { OverviewSystemStatusCard } from '../components/overview/system-status-card';
import { OverviewTopModelsCard } from '../components/overview/top-models-card';
import { formatUsdCost } from '../components/requests/request-logs-stats';
import { createUsageOverviewLoader } from '../components/usage/data';
import { usageDimensions } from '../components/usage/dimensions';
import { TokenUsageCharts } from '../components/usage/token-charts';
import type { UsageFilters, UsageMetric, UsageOverviewResponse } from '../components/usage/types';
import { useTranslation } from '../i18n/translation';
import { useSiteSettingsStore } from '../stores/site-settings-store';
import type { Route } from './+types/dashboard-index';
import { requireDashboardUser } from './guards';
import { revalidateOnPathnameChange } from './revalidation';
import {
  MILLISECONDS_PER_DAY,
  percentileFromBuckets,
  type HistogramBucket,
  type RequestLogListItem,
  type RequestLogStats,
} from '@floway-dev/gateway-contracts';
import { useLocale } from '@floway-dev/web-i18n';
import { formatCompactCount, formatCount, formatDuration, NO_READING } from '@floway-dev/web-lib';
import {
  OutcomeMessageBar,
  PageHeader,
  Panel,
  ResourceListActions,
  RouteLink,
  StatusBadge,
} from '@floway-dev/web-ui';
import { Tab, TabList, Text } from '@floway-dev/web-winui';

type OverviewScope = 'self' | 'all';

const EMPTY_USAGE_FILTERS: UsageFilters = {
  keyId: [],
  userId: [],
  model: [],
  upstream: [],
};

const rangeSpanMs = (preset: DashboardPreset): number =>
  preset === 'today'
    ? MILLISECONDS_PER_DAY
    : preset === '7d'
      ? 7 * MILLISECONDS_PER_DAY
      : 30 * MILLISECONDS_PER_DAY;

const fetchOverviewTtftP50 = async (
  preset: DashboardPreset,
  scope: OverviewScope,
  userId: number,
  nowMs: number,
  signal?: AbortSignal,
): Promise<number | null> => {
  const query = {
    ...dashboardFixedRangeQuery(preset, nowMs),
    format: 'buckets' as const,
    group_by: 'model' as const,
    dimension: 'model' as const,
    ...(scope === 'self' ? { filter_user_id: [String(userId)] } : {}),
  };
  const result = await callApi(() => api.api.performance.overview.$get(
    { query },
    signal ? { init: { signal } } : undefined,
  ));
  if (result.error || !('buckets' in result.data) || !('edges' in result.data)) return null;
  const countsByEdge = new Map<number, number>();
  for (const slice of result.data.buckets) {
    const cells = slice.total?.ttft ?? slice.rows.flatMap(row => row.ttft);
    for (const [edgeIndex, count] of cells) {
      countsByEdge.set(edgeIndex, (countsByEdge.get(edgeIndex) ?? 0) + count);
    }
  }
  const buckets: HistogramBucket[] = [];
  for (const [edgeIndex, count] of countsByEdge) {
    const bounds = result.data.edges.ttft_ms[edgeIndex];
    if (!bounds) continue;
    buckets.push({ lower: bounds[0], upper: bounds[1], count });
  }
  if (buckets.length === 0) return null;
  return percentileFromBuckets(buckets, 0.5);
};

interface OverviewData {
  stats: RequestLogStats | null;
  recent: RequestLogListItem[];
  usage: UsageOverviewResponse | null;
  ttftP50Ms: number | null;
  canViewAll: boolean;
  activeKeysCount: number | null;
  availableModelsCount: number | null;
  systemStatus: SystemStatus | null;
  announcement: string | null;
  error: string | null;
  loadedAt: number;
}

interface LoaderData extends OverviewData {
  userId: number;
  username: string;
  isAdmin: boolean;
}

const loadOverviewSnapshot = async (params: {
  userId: number;
  isAdmin: boolean;
  scope: OverviewScope;
  range: DashboardPreset;
  nowMs: number;
  signal?: AbortSignal;
}): Promise<OverviewData> => {
  const { userId, isAdmin, scope, range, nowMs, signal } = params;
  const startMs = nowMs - rangeSpanMs(range);
  const usageLoader = createUsageOverviewLoader();
  const usageFilters: UsageFilters = scope === 'self'
    ? { ...EMPTY_USAGE_FILTERS, userId: [String(userId)] }
    : EMPTY_USAGE_FILTERS;

  const [
    statsRes,
    recentRes,
    usageRes,
    ttftP50Ms,
    keysRes,
    modelsRes,
    siteRes,
    systemRes,
  ] = await Promise.all([
    fetchRequestLogStats({ view: scope, start_ms: startMs, end_ms: nowMs }, signal),
    fetchRequestLogs({ view: scope, limit: 6, page: 1 }, signal),
    usageLoader(range, 'model', usageFilters, nowMs, signal ?? new AbortController().signal),
    fetchOverviewTtftP50(range, scope, userId, nowMs, signal),
    callApi(() => api.api.keys.$get(undefined, signal ? { init: { signal } } : undefined)),
    callApi(() => api.api.models.$get({ query: {} }, signal ? { init: { signal } } : undefined)),
    getSiteSettings(),
    isAdmin ? getSystemStatus() : Promise.resolve(null),
  ]);

  const activeKeysCount = keysRes.error
    ? null
    : keysRes.data.filter(key => key.enabled).length;
  const availableModelsCount = modelsRes.error
    ? null
    : modelsRes.data.data.length;

  return {
    stats: statsRes.error ? null : statsRes.data,
    recent: recentRes.error ? [] : recentRes.data.records,
    usage: usageRes.error ? null : usageRes.data,
    ttftP50Ms,
    canViewAll: recentRes.error ? isAdmin : recentRes.data.canViewAll,
    activeKeysCount,
    availableModelsCount,
    systemStatus: systemRes && !systemRes.error ? systemRes.data : null,
    announcement: siteRes.error ? null : (siteRes.data.announcement ?? null),
    error: statsRes.error?.message ?? recentRes.error?.message ?? null,
    loadedAt: nowMs,
  };
};

export async function clientLoader({ request }: Route.ClientLoaderArgs): Promise<LoaderData> {
  const user = await requireDashboardUser();
  const initialScope: OverviewScope = user.isAdmin ? 'all' : 'self';
  const snapshot = await loadOverviewSnapshot({
    userId: user.id,
    isAdmin: user.isAdmin,
    scope: initialScope,
    range: 'today',
    nowMs: Date.now(),
    signal: request.signal,
  });
  return {
    ...snapshot,
    userId: user.id,
    username: user.username,
    isAdmin: user.isAdmin,
  };
}

export const shouldRevalidate = revalidateOnPathnameChange;

function KpiCard({
  label,
  value,
  subtext,
}: {
  label: string;
  value: string;
  subtext: string;
}) {
  return (
    <Panel className="flex flex-col gap-1 !p-4 min-w-0">
      <Text size={200} className="text-fui-fg3">{label}</Text>
      <Text size={600} weight="semibold" className="font-mono tabular-nums leading-tight" truncate wrap={false}>
        {value}
      </Text>
      <Text size={100} className="text-fui-fg3 tabular-nums" truncate wrap={false}>
        {subtext}
      </Text>
    </Panel>
  );
}

export default function DashboardIndex({ loaderData }: Route.ComponentProps) {
  const { t } = useTranslation();
  const locale = useLocale();
  const storeAnnouncement = useSiteSettingsStore(state => state.announcement);
  const storeLoaded = useSiteSettingsStore(state => state.loaded);

  const [scope, setScope] = useState<OverviewScope>(loaderData.isAdmin ? 'all' : 'self');
  const [range, setRange] = useState<DashboardPreset>('today');
  const [data, setData] = useState<OverviewData>(loaderData);
  const [source, setSource] = useState<LoaderData>(loaderData);
  const [refreshing, setRefreshing] = useState(false);
  const [chartMetric, setChartMetric] = useState<UsageMetric>('total');
  const [hiddenSeries, setHiddenSeries] = useState<Set<string>>(() => new Set());

  if (source !== loaderData) {
    setSource(loaderData);
    setData(loaderData);
    setScope(loaderData.isAdmin ? 'all' : 'self');
    setRange('today');
  }

  const reload = useCallback(async (nextScope: OverviewScope, nextRange: DashboardPreset) => {
    setRefreshing(true);
    try {
      const next = await loadOverviewSnapshot({
        userId: loaderData.userId,
        isAdmin: loaderData.isAdmin,
        scope: nextScope,
        range: nextRange,
        nowMs: Date.now(),
      });
      setData(next);
    } finally {
      setRefreshing(false);
    }
  }, [loaderData.isAdmin, loaderData.userId]);

  const handleScopeChange = (nextScope: OverviewScope) => {
    if (nextScope === scope) return;
    setScope(nextScope);
    setHiddenSeries(new Set());
    void reload(nextScope, range);
  };

  const handleRangeChange = (nextRange: DashboardPreset) => {
    if (nextRange === range) return;
    setRange(nextRange);
    setHiddenSeries(new Set());
    void reload(scope, nextRange);
  };

  const dimensions = useMemo(
    () => (data.usage === null
      ? null
      : usageDimensions({
          usage: data.usage,
          upstreams: data.usage.upstreams,
          currentUserId: String(loaderData.userId),
          t,
        })),
    [data.usage, loaderData.userId, t],
  );

  const stats = data.stats;
  const totalRequests = stats?.totalRequests ?? 0;
  const errorRequests = stats?.errorRequests ?? 0;
  const successRate = totalRequests > 0
    ? (((totalRequests - errorRequests) / totalRequests) * 100).toFixed(1)
    : '100.0';
  const totalTokens = stats ? stats.totalInputTokens + stats.totalOutputTokens : 0;
  const rangeLabel = t(`overview.range.${range}`);
  const effectiveAnnouncement = storeLoaded ? storeAnnouncement : data.announcement;
  const tokenBreakdownText = stats
    ? t('overview.kpi.tokenBreakdown', {
        input: formatCompactCount(stats.totalInputTokens, locale),
        output: formatCompactCount(stats.totalOutputTokens, locale),
      })
    : NO_READING;
  const tokenSubtext = stats && stats.totalCacheReadTokens > 0
    ? `${tokenBreakdownText} · ${t('overview.kpi.cacheRead', { count: formatCompactCount(stats.totalCacheReadTokens, locale) })}`
    : tokenBreakdownText;

  return (
    <section className="dashboard-page">
      <PageHeader
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {data.canViewAll && (
              <TabList
                aria-label={t('overview.scope.label')}
                selectedValue={scope}
                size="small"
                onTabSelect={(_, tabData) => handleScopeChange(tabData.value as OverviewScope)}
              >
                <Tab value="all">{t('overview.scope.all')}</Tab>
                <Tab value="self">{t('overview.scope.self')}</Tab>
              </TabList>
            )}
            <TabList
              aria-label={t('overview.range.label')}
              selectedValue={range}
              size="small"
              onTabSelect={(_, tabData) => handleRangeChange(tabData.value as DashboardPreset)}
            >
              <Tab value="today">{t('overview.range.today')}</Tab>
              <Tab value="7d">{t('overview.range.7d')}</Tab>
              <Tab value="30d">{t('overview.range.30d')}</Tab>
            </TabList>
            <ResourceListActions
              appearance="subtle"
              onRefresh={() => void reload(scope, range)}
              refreshLabel={t('overview.refresh')}
              refreshing={refreshing}
            />
          </div>
        }
        title={t('overview.title')}
      />

      <div className="flex items-center gap-2">
        <Text size={300} className="text-fui-fg2">
          {t('overview.welcome', { username: loaderData.username })}
        </Text>
        <StatusBadge tone={loaderData.isAdmin ? 'accent' : 'neutral'}>
          {t(loaderData.isAdmin ? 'overview.roleAdmin' : 'overview.roleMember')}
        </StatusBadge>
      </div>

      {data.error && (
        <OutcomeMessageBar onDismiss={() => setData(current => ({ ...current, error: null }))}>
          {data.error}
        </OutcomeMessageBar>
      )}

      <OverviewAnnouncementCard announcement={effectiveAnnouncement} isAdmin={loaderData.isAdmin} />

      <div className="grid grid-cols-4 gap-3 max-[1100px]:grid-cols-2 max-[560px]:grid-cols-1">
        <KpiCard
          label={t('overview.kpi.requests')}
          subtext={
            errorRequests > 0
              ? `${t('overview.kpi.successRate', { rate: successRate })} · ${t('overview.kpi.failedCount', { count: formatCount(errorRequests, locale) })}`
              : t('overview.kpi.successRate', { rate: successRate })
          }
          value={stats ? formatCount(totalRequests, locale) : NO_READING}
        />
        <KpiCard
          label={t('overview.kpi.tokens')}
          subtext={tokenSubtext}
          value={stats ? formatCompactCount(totalTokens, locale) : NO_READING}
        />
        <KpiCard
          label={t('overview.kpi.cost')}
          subtext={t('overview.kpi.costHint', { range: rangeLabel })}
          value={stats ? formatUsdCost(stats.totalCostUsd) : NO_READING}
        />
        <KpiCard
          label={t('overview.kpi.throughput')}
          subtext={
            data.ttftP50Ms !== null
              ? t('overview.kpi.ttftAvg', { value: formatDuration(Math.round(data.ttftP50Ms), locale) })
              : t('overview.kpi.noTtft')
          }
          value={
            stats
              ? `${formatCount(stats.rpm, locale)} / ${formatCompactCount(stats.tpm, locale)}`
              : NO_READING
          }
        />
      </div>

      <div className="grid grid-cols-[minmax(0,2fr)_minmax(290px,1fr)] gap-4 max-[1050px]:grid-cols-1 items-start">
        <Panel className="flex flex-col gap-2 !p-4 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <Text size={300} weight="semibold">{t('overview.chart.title')}</Text>
            <RouteLink to="/dashboard/monitor/usage">
              {t('overview.chart.viewAll')}
            </RouteLink>
          </div>
          <TokenUsageCharts
            dimensions={dimensions}
            groupBy="model"
            hidden={hiddenSeries}
            loadedAt={data.loadedAt}
            metric={chartMetric}
            onHiddenChange={setHiddenSeries}
            onMetricChange={setChartMetric}
            range={range}
            title={null}
            upstreams={data.usage?.upstreams ?? []}
            usage={data.usage}
          />
        </Panel>

        <div className="flex flex-col gap-4 min-w-0">
          <OverviewQuickConnectCard
            activeKeysCount={data.activeKeysCount}
            availableModelsCount={data.availableModelsCount}
          />
          {loaderData.isAdmin && <OverviewSystemStatusCard status={data.systemStatus} />}
        </div>
      </div>

      <div className="grid grid-cols-[minmax(0,5fr)_minmax(0,7fr)] gap-4 max-[1150px]:grid-cols-1 items-stretch">
        <OverviewTopModelsCard usage={data.usage} />
        <OverviewRecentRequestsCard now={data.loadedAt} records={data.recent} />
      </div>
    </section>
  );
}
