import { useTranslation } from '../../i18n/translation';
import type { RequestLogStats } from '@floway-dev/gateway-contracts';
import { useLocale } from '@floway-dev/web-i18n';
import { formatCompactCount, formatCount, NO_READING } from '@floway-dev/web-lib';
import { StatusBadge } from '@floway-dev/web-ui';
import { Text, makeStyles } from '@floway-dev/web-winui';

const useStyles = makeStyles({
  bar: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '8px',
  },
  pill: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '8px',
    padding: '4px 10px',
    borderRadius: 'var(--borderRadiusMedium)',
    border: '1px solid var(--winui-card-stroke-default)',
    backgroundColor: 'var(--winui-layer-fill-default)',
    minHeight: '30px',
  },
  label: {
    color: 'var(--colorNeutralForeground3)',
  },
  value: {
    fontWeight: 600,
    fontVariantNumeric: 'tabular-nums',
  },
  sub: {
    color: 'var(--colorNeutralForeground3)',
    fontVariantNumeric: 'tabular-nums',
  },
});

export const formatUsdCost = (costUsd: string | null): string => {
  if (costUsd === null) return NO_READING;
  const num = Number(costUsd);
  if (!Number.isFinite(num)) return `$${costUsd}`;
  if (num === 0) return '$0';
  if (num >= 1) return `$${num.toFixed(4).replace(/\.?0+$/, '')}`;
  if (num >= 0.001) return `$${num.toFixed(6).replace(/\.?0+$/, '')}`;
  return `$${costUsd}`;
};

export function RequestLogsStatsBar({
  stats,
  loading,
  sensitiveVisible,
}: {
  stats: RequestLogStats | null;
  loading: boolean;
  sensitiveVisible: boolean;
}) {
  const s = useStyles();
  const { t } = useTranslation();
  const locale = useLocale();

  const totalTokens = stats ? stats.totalInputTokens + stats.totalOutputTokens : 0;

  return (
    <div className={s.bar} aria-busy={loading}>
      <div className={s.pill}>
        <Text size={200} className={s.label}>{t('requests.logs.stats.requests')}</Text>
        <Text size={200} className={s.value}>
          {stats ? formatCount(stats.totalRequests, locale) : NO_READING}
        </Text>
        {stats !== null && stats.errorRequests > 0 && (
          <StatusBadge tone="danger">
            {t('requests.logs.stats.errors', { count: stats.errorRequests })}
          </StatusBadge>
        )}
      </div>

      <div className={s.pill}>
        <Text size={200} className={s.label}>{t('requests.logs.stats.cost')}</Text>
        <Text size={200} className={`${s.value} font-mono`}>
          {!sensitiveVisible ? '••••' : stats ? formatUsdCost(stats.totalCostUsd) : NO_READING}
        </Text>
      </div>

      <div className={s.pill}>
        <Text size={200} className={s.label}>{t('requests.logs.stats.tokens')}</Text>
        <Text size={200} className={`${s.value} font-mono`}>
          {stats ? formatCompactCount(totalTokens, locale) : NO_READING}
        </Text>
        {stats !== null && (stats.totalCacheReadTokens > 0 || stats.totalCacheWriteTokens > 0) && (
          <Text size={100} className={`${s.sub} font-mono`}>
            {t('requests.logs.stats.cacheHit', {
              read: formatCompactCount(stats.totalCacheReadTokens, locale),
              write: formatCompactCount(stats.totalCacheWriteTokens, locale),
            })}
          </Text>
        )}
      </div>

      <div className={s.pill}>
        <Text size={200} className={s.label}>{t('requests.logs.stats.rpm')}</Text>
        <Text size={200} className={`${s.value} font-mono`}>
          {stats ? formatCount(stats.rpm, locale) : NO_READING}
        </Text>
      </div>

      <div className={s.pill}>
        <Text size={200} className={s.label}>{t('requests.logs.stats.tpm')}</Text>
        <Text size={200} className={`${s.value} font-mono`}>
          {stats ? formatCompactCount(stats.tpm, locale) : NO_READING}
        </Text>
      </div>
    </div>
  );
}
