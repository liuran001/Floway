import { Server20Regular } from '@fluentui/react-icons';

import type { SystemStatus } from '../../api/site-settings';
import { useTranslation } from '../../i18n/translation';
import { useLocale } from '@floway-dev/web-i18n';
import { formatBytes, formatCount, NO_READING } from '@floway-dev/web-lib';
import { Panel, RouteLink, StatusBadge } from '@floway-dev/web-ui';
import { Text } from '@floway-dev/web-winui';

const formatUptime = (seconds: number): string => {
  if (seconds < 60) return `${seconds}s`;
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor((seconds % 86_400) / 3_600);
  const minutes = Math.floor((seconds % 3_600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
};

function InfoRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 py-1.5 border-b border-[var(--winui-divider-stroke-default)] last:border-b-0 min-w-0">
      <Text size={200} className="text-fui-fg3 flex-none">{label}</Text>
      <div className="font-mono tabular-nums text-right min-w-0 truncate">{value}</div>
    </div>
  );
}

export function OverviewSystemStatusCard({ status }: { status: SystemStatus | null }) {
  const { t } = useTranslation();
  const locale = useLocale();

  if (status === null) return null;

  const runtimeLabel = status.runtime.kind === 'cloudflare'
    ? t('overview.system.runtimeCloudflare')
    : status.runtime.nodeVersion
      ? `${t('overview.system.runtimeNode')} v${status.runtime.nodeVersion}`
      : t('overview.system.runtimeNode');

  const logsSummary = !status.requestLogs.enabled
    ? t('overview.system.logsDisabled')
    : status.requestLogs.retentionDays === null
      ? t('overview.system.logsPermanent')
      : t('overview.system.logsRetention', { days: String(status.requestLogs.retentionDays) });

  return (
    <Panel className="flex flex-col gap-2 !p-4 min-w-0">
      <div className="flex items-center justify-between gap-2 pb-1">
        <div className="flex items-center gap-2 min-w-0">
          <Server20Regular aria-hidden="true" className="text-[var(--colorBrandForeground1)] flex-none" />
          <Text size={300} weight="semibold">{t('overview.system.title')}</Text>
        </div>
        <RouteLink to="/dashboard/admin/site-settings">
          {t('overview.system.manage')}
        </RouteLink>
      </div>

      <div className="flex flex-col min-w-0">
        <InfoRow label={t('overview.system.runtime')} value={runtimeLabel} />
        <InfoRow label={t('overview.system.location')} value={status.runtime.location} />
        {status.runtime.uptimeSeconds !== null && (
          <InfoRow label={t('overview.system.uptime')} value={formatUptime(status.runtime.uptimeSeconds)} />
        )}
        {status.runtime.memoryRssBytes !== null && (
          <InfoRow
            label={t('overview.system.memory')}
            value={
              status.runtime.heapUsedBytes !== null
                ? t('overview.system.memoryDetail', {
                    rss: formatBytes(status.runtime.memoryRssBytes, locale),
                    heap: formatBytes(status.runtime.heapUsedBytes, locale),
                  })
                : formatBytes(status.runtime.memoryRssBytes, locale)
            }
          />
        )}
        <InfoRow
          label={t('overview.system.upstreams')}
          value={
            <StatusBadge
              tone={status.counts.upstreamsEnabled > 0 ? 'success' : 'warning'}
            >
              {t('overview.system.upstreamsValue', {
                enabled: formatCount(status.counts.upstreamsEnabled, locale),
                total: formatCount(status.counts.upstreamsTotal, locale),
              })}
            </StatusBadge>
          }
        />
        <InfoRow
          label={t('overview.system.users')}
          value={formatCount(status.counts.usersTotal, locale)}
        />
        <InfoRow
          label={t('overview.system.activeKeys')}
          value={formatCount(status.counts.apiKeysActive, locale)}
        />
        <InfoRow
          label={t('overview.system.requestLogs')}
          value={logsSummary || NO_READING}
        />
      </div>
    </Panel>
  );
}
