import {
  CheckmarkCircleRegular,
  ChevronLeftRegular,
  ChevronRightRegular,
  DismissCircleRegular,
  DocumentTextRegular,
  FlashRegular,
  TimerRegular,
  WarningRegular,
} from '@fluentui/react-icons';

import { useTranslation } from '../../i18n/translation';
import { UpstreamBadge } from '../upstreams/upstream-kind-badge';
import { formatUsdCost } from './request-logs-stats';
import type { RequestLogListItem } from '@floway-dev/gateway-contracts';
import { useLocale } from '@floway-dev/web-i18n';
import {
  dateTime,
  formatCompactCount,
  formatCount,
  formatDuration,
  NO_READING,
  relativeTime,
  shortDate,
  useNow,
} from '@floway-dev/web-lib';
import { Dropdown, EmptyState, HttpStatusBadge, StatusBadge, TruncationTooltip } from '@floway-dev/web-ui';
import { Button, Option, Spinner, Text, Tooltip, makeStyles, mergeClasses } from '@floway-dev/web-winui';

export const REQUEST_LOG_PAGE_SIZES = [20, 50, 100, 200] as const;
export type RequestLogPageSize = (typeof REQUEST_LOG_PAGE_SIZES)[number];

const buildPageItems = (current: number, totalPages: number): Array<number | 'ellipsis-left' | 'ellipsis-right'> => {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, index) => index + 1);
  }
  const items: Array<number | 'ellipsis-left' | 'ellipsis-right'> = [1];
  const windowStart = Math.max(2, current - 1);
  const windowEnd = Math.min(totalPages - 1, current + 1);
  if (windowStart > 2) items.push('ellipsis-left');
  for (let p = windowStart; p <= windowEnd; p += 1) {
    items.push(p);
  }
  if (windowEnd < totalPages - 1) items.push('ellipsis-right');
  items.push(totalPages);
  return items;
};

const useStyles = makeStyles({
  tableWrap: {
    width: '100%',
    overflowX: 'auto',
  },
  table: {
    width: '100%',
    borderCollapse: 'collapse',
    fontSize: '13px',
  },
  th: {
    textAlign: 'left',
    padding: '8px 12px',
    fontWeight: 600,
    fontSize: '12px',
    color: 'var(--colorNeutralForeground3)',
    borderBottom: '1px solid var(--winui-divider-stroke-default)',
    whiteSpace: 'nowrap',
  },
  row: {
    cursor: 'pointer',
    borderBottom: '1px solid var(--winui-divider-stroke-default)',
    ':hover': {
      backgroundColor: 'var(--winui-subtle-fill-secondary)',
    },
  },
  rowError: {
    backgroundColor: 'color-mix(in srgb, var(--winui-system-fill-critical) 6%, transparent)',
    ':hover': {
      backgroundColor: 'color-mix(in srgb, var(--winui-system-fill-critical) 11%, transparent)',
    },
  },
  rowSelected: {
    backgroundColor: 'color-mix(in srgb, var(--colorBrandBackground) 14%, transparent)',
    ':hover': {
      backgroundColor: 'color-mix(in srgb, var(--colorBrandBackground) 18%, transparent)',
    },
  },
  tdSelectedFirst: {
    boxShadow: 'inset 3px 0 0 var(--colorBrandForeground1)',
  },
  td: {
    padding: '8px 12px',
    verticalAlign: 'middle',
    whiteSpace: 'nowrap',
  },
  success: { color: 'var(--winui-system-fill-success)' },
  warning: { color: 'var(--winui-system-fill-caution)' },
  error: { color: 'var(--winui-system-fill-critical)' },
});

const outcomeSeverity = (record: RequestLogListItem): 'success' | 'warning' | 'error' => {
  if (record.outcome === 'ok') return 'success';
  if (record.outcome === 'aborted' || (record.status !== null && record.status >= 400 && record.status < 500)) {
    return 'warning';
  }
  return 'error';
};

export function RequestLogsTable({
  records,
  showUserColumn,
  showUpstreamColumn,
  selectedId,
  sensitiveVisible,
  page,
  pageSize,
  totalCount,
  hasMore,
  loadingPage,
  hasActiveFilters,
  onSelect,
  onOpenPayload,
  onPageChange,
  onPageSizeChange,
}: {
  records: RequestLogListItem[];
  showUserColumn: boolean;
  showUpstreamColumn: boolean;
  selectedId: string | null;
  sensitiveVisible: boolean;
  page: number;
  pageSize: RequestLogPageSize;
  totalCount: number | null;
  hasMore: boolean;
  loadingPage: boolean;
  hasActiveFilters: boolean;
  onSelect: (id: string) => void;
  onOpenPayload: (id: string) => void;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: RequestLogPageSize) => void;
}) {
  const s = useStyles();
  const { t } = useTranslation();
  const locale = useLocale();
  const now = useNow(10_000);

  if (records.length === 0 && !loadingPage && page === 1) {
    return (
      <EmptyState
        className="py-12 px-6"
        title={t(hasActiveFilters ? 'requests.noMatches' : 'requests.empty')}
      />
    );
  }

  const totalPages = totalCount !== null
    ? Math.max(1, Math.ceil(totalCount / pageSize))
    : (hasMore ? page + 1 : Math.max(1, page));
  const pageItems = buildPageItems(page, totalPages);
  const canGoPrev = page > 1 && !loadingPage;
  const canGoNext = (totalCount !== null ? page < totalPages : hasMore) && !loadingPage;

  return (
    <div className="flex flex-col min-w-0">
      <div className={s.tableWrap}>
        <table className={s.table} aria-label={t('requests.listLabel')}>
          <thead>
            <tr>
              <th className={s.th}>{t('requests.logs.columns.time')}</th>
              {showUserColumn && <th className={s.th}>{t('requests.logs.columns.user')}</th>}
              <th className={s.th}>{t('requests.logs.columns.key')}</th>
              <th className={s.th}>{t('requests.logs.columns.model')}</th>
              {showUpstreamColumn && <th className={s.th}>{t('requests.logs.columns.upstream')}</th>}
              <th className={s.th}>{t('requests.logs.columns.tokens')}</th>
              <th className={s.th}>{t('requests.logs.columns.cost')}</th>
              <th className={s.th}>{t('requests.logs.columns.timing')}</th>
              <th className={s.th}>{t('requests.logs.columns.details')}</th>
            </tr>
          </thead>
          <tbody>
            {records.map(record => {
              const severity = outcomeSeverity(record);
              const StatusIcon = severity === 'success'
                ? CheckmarkCircleRegular
                : severity === 'warning'
                  ? WarningRegular
                  : DismissCircleRegular;
              const selected = selectedId === record.id;
              const cacheWriteTotal = record.cacheWriteTokens + record.cacheWrite1hTokens;
              const hasTokens = record.inputTokens > 0 || record.outputTokens > 0;
              const speedTps = record.tpotUs !== null && record.tpotUs > 0
                ? (1_000_000 / record.tpotUs).toFixed(1)
                : null;
              const modelAliased = record.requestedModel !== null
                && record.model !== null
                && record.requestedModel !== record.model;

              return (
                <tr
                  key={record.id}
                  aria-selected={selected}
                  className={mergeClasses(
                    s.row,
                    record.outcome !== 'ok' && s.rowError,
                    selected && s.rowSelected,
                  )}
                  onClick={() => onSelect(record.id)}
                >
                  <td className={mergeClasses(s.td, selected && s.tdSelectedFirst)}>
                    <div className="flex items-center gap-2">
                      <StatusIcon aria-hidden="true" className={s[severity]} fontSize={18} />
                      <div className="flex flex-col">
                        <div className="flex items-center gap-1.5">
                          {record.status !== null && <HttpStatusBadge severity={severity}>{record.status}</HttpStatusBadge>}
                          <Tooltip content={dateTime(record.createdAt, locale)} relationship="description">
                            <Text size={200} className="text-fui-fg3 tabular-nums">
                              {relativeTime(record.createdAt, locale, { now, pastOnly: true, style: 'narrow' }) ?? shortDate(record.createdAt, locale)}
                            </Text>
                          </Tooltip>
                        </div>
                        <Text size={100} className="text-fui-fg3 font-mono max-w-[180px]" truncate wrap={false}>
                          {record.path}
                        </Text>
                      </div>
                    </div>
                  </td>

                  {showUserColumn && (
                    <td className={s.td}>
                      <Text size={200} className="max-w-[120px] block" truncate wrap={false}>
                        {!sensitiveVisible ? '••••' : (record.username ?? `#${record.userId}`)}
                      </Text>
                    </td>
                  )}

                  <td className={s.td}>
                    <div className="flex items-center gap-1.5 max-w-[160px]">
                      <Text size={200} truncate wrap={false}>
                        {!sensitiveVisible ? '••••' : (record.keyName ?? record.keyId)}
                      </Text>
                      {record.keyDeleted && (
                        <StatusBadge tone="neutral">{t('requests.logs.badges.deletedKey')}</StatusBadge>
                      )}
                    </div>
                  </td>

                  <td className={s.td}>
                    <div className="flex flex-col max-w-[220px]">
                      <Text size={200} className="font-mono font-medium" truncate wrap={false}>
                        {record.model ?? record.requestedModel ?? t('requests.unknownModel')}
                      </Text>
                      <div className="flex items-center gap-1.5 text-fui-fg3">
                        <Text size={100} className="text-fui-fg3">
                          {t(`requests.logs.operations.${record.operation}`)}
                        </Text>
                        {modelAliased && (
                          <Text size={100} className="text-fui-fg3 font-mono" truncate wrap={false}>
                            ← {record.requestedModel}
                          </Text>
                        )}
                      </div>
                    </div>
                  </td>

                  {showUpstreamColumn && (
                    <td className={s.td}>
                      {record.upstream
                        ? <UpstreamBadge upstream={record.upstream} label={record.upstream.name} />
                        : <Text size={200} className="text-fui-fg3">{NO_READING}</Text>}
                    </td>
                  )}

                  <td className={s.td}>
                    {hasTokens ? (
                      <div className="flex flex-col font-mono tabular-nums">
                        <Text size={200}>
                          {formatCompactCount(record.inputTokens, locale)} / {formatCompactCount(record.outputTokens, locale)}
                        </Text>
                        {(record.cacheReadTokens > 0 || cacheWriteTotal > 0) && (
                          <Text size={100} className="text-fui-fg3">
                            {record.cacheReadTokens > 0 ? `↓${formatCompactCount(record.cacheReadTokens, locale)}` : ''}
                            {record.cacheReadTokens > 0 && cacheWriteTotal > 0 ? ' ' : ''}
                            {cacheWriteTotal > 0 ? `↑${formatCompactCount(cacheWriteTotal, locale)}` : ''}
                          </Text>
                        )}
                      </div>
                    ) : (
                      <Text size={200} className="text-fui-fg3">{NO_READING}</Text>
                    )}
                  </td>

                  <td className={s.td}>
                    <Text size={200} className="font-mono tabular-nums">
                      {!sensitiveVisible ? '••••' : formatUsdCost(record.costUsd)}
                    </Text>
                  </td>

                  <td className={s.td}>
                    <div className="flex flex-col tabular-nums">
                      <span className="inline-flex items-center gap-1">
                        <TimerRegular aria-hidden="true" fontSize={14} className="text-fui-fg3" />
                        <Text size={200}>{formatDuration(record.durationMs, locale)}</Text>
                        {record.ttftMs !== null && (
                          <span className="inline-flex items-center gap-0.5 text-fui-fg3 ml-1">
                            <FlashRegular aria-hidden="true" fontSize={13} />
                            <Text size={100}>{formatDuration(record.ttftMs, locale)}</Text>
                          </span>
                        )}
                      </span>
                      <div className="flex items-center gap-1.5 text-fui-fg3">
                        {record.isStream && (
                          <Text size={100} className="text-fui-fg3">{t('requests.logs.badges.stream')}</Text>
                        )}
                        {speedTps !== null && (
                          <Text size={100} className="text-fui-fg3 font-mono">{speedTps} tok/s</Text>
                        )}
                      </div>
                    </div>
                  </td>

                  <td className={s.td}>
                    <div className="flex items-center gap-1.5 max-w-[200px]">
                      {record.dumpAvailable && (
                        <Button
                          appearance="outline"
                          icon={<DocumentTextRegular />}
                          size="small"
                          onClick={event => {
                            event.stopPropagation();
                            onOpenPayload(record.id);
                          }}
                        >
                          {t('requests.logs.badges.hasDump')}
                        </Button>
                      )}
                      {record.errorSummary ? (
                        <TruncationTooltip content={record.errorSummary} relationship="label">
                          {measureRef => (
                            <Text size={200} className={mergeClasses('max-w-[160px]', s.error)} ref={measureRef} truncate wrap={false}>
                              {record.errorSummary}
                            </Text>
                          )}
                        </TruncationTooltip>
                      ) : !record.dumpAvailable ? (
                        <Text size={200} className="text-fui-fg3">{NO_READING}</Text>
                      ) : null}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-t border-[var(--winui-divider-stroke-default)]">
        <div className="flex flex-wrap items-center gap-3">
          <Text size={200} className="text-fui-fg3 tabular-nums">
            {totalCount !== null
              ? t('requests.logs.pagination.summary', {
                  total: formatCount(totalCount, locale),
                  page: formatCount(page, locale),
                  totalPages: formatCount(totalPages, locale),
                })
              : t('requests.logs.pagination.pageOnly', {
                  page: formatCount(page, locale),
                })}
          </Text>
          <div className="inline-flex items-center gap-1.5">
            <Dropdown
              aria-label={t('requests.logs.pagination.perPageLabel')}
              className="min-w-[104px]"
              selectedOptions={[String(pageSize)]}
              size="small"
              value={t('requests.logs.pagination.perPageOption', { count: String(pageSize) })}
              onOptionSelect={(_, data) => {
                const parsed = Number(data.optionValue);
                if ((REQUEST_LOG_PAGE_SIZES as readonly number[]).includes(parsed)) {
                  onPageSizeChange(parsed as RequestLogPageSize);
                }
              }}
            >
              {REQUEST_LOG_PAGE_SIZES.map(size => {
                const label = t('requests.logs.pagination.perPageOption', { count: String(size) });
                return (
                  <Option key={size} text={label} value={String(size)}>
                    {label}
                  </Option>
                );
              })}
            </Dropdown>
          </div>
          {loadingPage && <Spinner size="tiny" />}
        </div>

        <nav aria-label={t('requests.logs.pagination.navLabel')} className="flex items-center gap-1">
          <Button
            appearance="subtle"
            aria-label={t('requests.logs.pagination.previous')}
            disabled={!canGoPrev}
            icon={<ChevronLeftRegular />}
            size="small"
            onClick={() => onPageChange(page - 1)}
          />
          {pageItems.map(item => (
            typeof item === 'number' ? (
              <Button
                key={item}
                appearance={item === page ? 'primary' : 'subtle'}
                aria-current={item === page ? 'page' : undefined}
                disabled={loadingPage}
                size="small"
                onClick={() => {
                  if (item !== page) onPageChange(item);
                }}
              >
                {formatCount(item, locale)}
              </Button>
            ) : (
              <Text key={item} size={200} className="px-1.5 text-fui-fg3 select-none">…</Text>
            )
          ))}
          <Button
            appearance="subtle"
            aria-label={t('requests.logs.pagination.next')}
            disabled={!canGoNext}
            icon={<ChevronRightRegular />}
            size="small"
            onClick={() => onPageChange(page + 1)}
          />
        </nav>
      </div>
    </div>
  );
}
