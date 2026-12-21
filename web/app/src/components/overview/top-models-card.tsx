import { useMemo } from 'react';

import { useTranslation } from '../../i18n/translation';
import { formatUsdCost } from '../requests/request-logs-stats';
import type { UsageOverviewResponse } from '../usage/types';
import { useLocale } from '@floway-dev/web-i18n';
import { formatCompactCount, formatCount } from '@floway-dev/web-lib';
import { EmptyStateLine, Panel } from '@floway-dev/web-ui';
import { Text } from '@floway-dev/web-winui';

interface RankedModel {
  model: string;
  requests: number;
  tokens: number;
  costUsd: string | null;
}

const sumRecordTokens = (metrics: Partial<Record<string, string>>): number => {
  let total = 0;
  for (const key of [
    'input_tokens',
    'output_tokens',
    'input_cache_read_tokens',
    'input_cache_write_tokens',
    'input_cache_write_1h_tokens',
  ]) {
    const raw = metrics[key];
    if (raw !== undefined) {
      const n = Number(raw);
      if (Number.isFinite(n)) total += n;
    }
  }
  return total;
};

export function OverviewTopModelsCard({ usage }: { usage: UsageOverviewResponse | null }) {
  const { t } = useTranslation();
  const locale = useLocale();

  const topModels = useMemo<RankedModel[]>(() => {
    if (!usage) return [];
    return usage.axes.model
      .map(row => ({
        model: row.group,
        requests: row.requests,
        tokens: sumRecordTokens(row.metrics),
        costUsd: row.cost,
      }))
      .sort((a, b) => (b.tokens - a.tokens) || (b.requests - a.requests))
      .slice(0, 5);
  }, [usage]);

  const maxWeight = useMemo(() => {
    if (topModels.length === 0) return 1;
    const maxTokens = Math.max(...topModels.map(m => m.tokens));
    if (maxTokens > 0) return maxTokens;
    return Math.max(1, ...topModels.map(m => m.requests));
  }, [topModels]);

  return (
    <Panel className="flex flex-col gap-3 !p-4 min-w-0 h-full">
      <Text size={300} weight="semibold">{t('overview.topModels.title')}</Text>
      {topModels.length === 0 ? (
        <EmptyStateLine>{t('overview.topModels.empty')}</EmptyStateLine>
      ) : (
        <div className="flex flex-col gap-2.5 min-w-0">
          {topModels.map((entry, index) => {
            const weight = entry.tokens > 0 ? entry.tokens : entry.requests;
            const pct = Math.max(4, Math.min(100, Math.round((weight / maxWeight) * 100)));
            return (
              <div className="flex flex-col gap-1 min-w-0" key={entry.model}>
                <div className="flex items-center justify-between gap-2 min-w-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <Text size={100} className="font-mono text-fui-fg3 w-4 flex-none tabular-nums">
                      #{index + 1}
                    </Text>
                    <Text size={200} className="font-mono min-w-0" truncate wrap={false}>
                      {entry.model}
                    </Text>
                  </div>
                  <div className="flex items-center gap-2.5 flex-none font-mono tabular-nums">
                    <Text size={100} className="text-fui-fg3">
                      {t('overview.topModels.requests', { count: formatCount(entry.requests, locale) })}
                    </Text>
                    <Text size={200}>
                      {formatCompactCount(entry.tokens, locale)}
                    </Text>
                    {entry.costUsd !== null && (
                      <Text size={100} className="text-fui-fg3 min-w-[54px] text-right">
                        {formatUsdCost(entry.costUsd)}
                      </Text>
                    )}
                  </div>
                </div>
                <div className="h-1.5 rounded-full bg-[var(--winui-subtle-fill-secondary)] overflow-hidden">
                  <div
                    className="h-full rounded-full bg-[var(--colorBrandForeground1)]"
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </Panel>
  );
}
