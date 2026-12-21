import { useNavigate } from 'react-router';

import { useTranslation } from '../../i18n/translation';
import { formatUsdCost } from '../requests/request-logs-stats';
import type { RequestLogListItem } from '@floway-dev/gateway-contracts';
import { useLocale } from '@floway-dev/web-i18n';
import {
  formatCompactCount,
  formatDuration,
  NO_READING,
  relativeTime,
  shortDate,
} from '@floway-dev/web-lib';
import { EmptyStateLine, HttpStatusBadge, Panel, RouteLink } from '@floway-dev/web-ui';
import { Text } from '@floway-dev/web-winui';

export function OverviewRecentRequestsCard({
  now,
  records,
}: {
  now: number;
  records: readonly RequestLogListItem[];
}) {
  const { t } = useTranslation();
  const locale = useLocale();
  const navigate = useNavigate();

  return (
    <Panel className="flex flex-col gap-3 !p-4 min-w-0 h-full">
      <div className="flex items-center justify-between gap-2">
        <Text size={300} weight="semibold">{t('overview.recent.title')}</Text>
        <RouteLink to="/dashboard/monitor/requests">
          {t('overview.recent.viewAll')}
        </RouteLink>
      </div>

      {records.length === 0 ? (
        <EmptyStateLine>{t('overview.recent.empty')}</EmptyStateLine>
      ) : (
        <div className="overflow-x-auto -mx-4">
          <table aria-label={t('overview.recent.title')} className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-[var(--winui-divider-stroke-default)] text-[12px] text-fui-fg3">
                <th className="font-medium py-2 pl-4 pr-3 whitespace-nowrap">{t('overview.recent.columns.timeStatus')}</th>
                <th className="font-medium py-2 px-3 whitespace-nowrap">{t('overview.recent.columns.model')}</th>
                <th className="font-medium py-2 px-3 whitespace-nowrap">{t('overview.recent.columns.tokens')}</th>
                <th className="font-medium py-2 px-3 whitespace-nowrap">{t('overview.recent.columns.timing')}</th>
                <th className="font-medium py-2 pl-3 pr-4 text-right whitespace-nowrap">{t('overview.recent.columns.cost')}</th>
              </tr>
            </thead>
            <tbody>
              {records.map(record => {
                const severity = record.outcome === 'ok'
                  ? 'success'
                  : record.outcome === 'aborted'
                    ? 'warning'
                    : 'error';
                const totalTokens = record.inputTokens + record.outputTokens;
                return (
                  <tr
                    className="border-b border-[var(--winui-divider-stroke-default)] last:border-b-0 cursor-pointer hover:bg-[var(--winui-subtle-fill-secondary)] transition-colors"
                    key={record.id}
                    onClick={() => void navigate(`/dashboard/monitor/requests?record=${encodeURIComponent(record.id)}`)}
                  >
                    <td className="py-2 pl-4 pr-3 whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        <HttpStatusBadge severity={severity}>
                          {record.status ?? NO_READING}
                        </HttpStatusBadge>
                        <Text size={200} className="text-fui-fg3 tabular-nums">
                          {relativeTime(record.createdAt, locale, { now, pastOnly: true, style: 'narrow' }) ?? shortDate(record.createdAt, locale)}
                        </Text>
                      </div>
                    </td>
                    <td className="py-2 px-3 max-w-[200px]">
                      <Text size={200} className="font-mono" truncate wrap={false}>
                        {record.model ?? record.requestedModel ?? record.path}
                      </Text>
                    </td>
                    <td className="py-2 px-3 whitespace-nowrap font-mono tabular-nums">
                      <Text size={200}>
                        {totalTokens > 0
                          ? `${formatCompactCount(record.inputTokens, locale)} / ${formatCompactCount(record.outputTokens, locale)}`
                          : NO_READING}
                      </Text>
                    </td>
                    <td className="py-2 px-3 whitespace-nowrap font-mono tabular-nums">
                      <Text size={200}>{formatDuration(record.durationMs, locale)}</Text>
                    </td>
                    <td className="py-2 pl-3 pr-4 text-right whitespace-nowrap font-mono tabular-nums">
                      <Text size={200}>{formatUsdCost(record.costUsd)}</Text>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
