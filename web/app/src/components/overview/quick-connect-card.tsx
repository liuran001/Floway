import {
  Chat20Regular,
  Clipboard20Regular,
  DocumentText20Regular,
  Key20Regular,
  PlugConnected20Regular,
} from '@fluentui/react-icons';
import { Link } from 'react-router';

import { useTranslation } from '../../i18n/translation';
import { useLocale } from '@floway-dev/web-i18n';
import { formatCount } from '@floway-dev/web-lib';
import {
  Panel,
  TooltipIconButton,
  copyOutcomeIcon,
  useCopyLabel,
  useCopyToClipboard,
} from '@floway-dev/web-ui';
import { Text } from '@floway-dev/web-winui';

export function OverviewQuickConnectCard({
  activeKeysCount,
  availableModelsCount,
}: {
  activeKeysCount: number | null;
  availableModelsCount: number | null;
}) {
  const { t } = useTranslation();
  const locale = useLocale();
  const { copy, outcomeFor } = useCopyToClipboard();
  const copyLabel = useCopyLabel();

  const endpoint = typeof window === 'undefined' ? '/v1' : `${window.location.origin}/v1`;
  const quickLinks = [
    { to: '/dashboard/services/api-keys', label: t('overview.quickConnect.links.apiKeys'), icon: Key20Regular },
    { to: '/dashboard/playground', label: t('overview.quickConnect.links.playground'), icon: Chat20Regular },
    { to: '/dashboard/services/api-docs', label: t('overview.quickConnect.links.apiDocs'), icon: DocumentText20Regular },
    { to: '/dashboard/monitor/requests', label: t('overview.quickConnect.links.requests'), icon: Clipboard20Regular },
  ];

  return (
    <Panel className="flex flex-col gap-3 !p-4 min-w-0">
      <div className="flex items-center gap-2">
        <PlugConnected20Regular aria-hidden="true" className="text-[var(--colorBrandForeground1)] flex-none" />
        <Text size={300} weight="semibold">{t('overview.quickConnect.title')}</Text>
      </div>

      <div className="flex flex-col gap-1 min-w-0">
        <Text size={100} className="text-fui-fg3">{t('overview.quickConnect.endpointLabel')}</Text>
        <div className="flex items-center justify-between gap-1.5 rounded-md border border-[var(--winui-card-stroke-default)] bg-[var(--winui-layer-fill-default)] pl-2.5 pr-1 py-1 min-w-0">
          <Text size={200} className="font-mono min-w-0" truncate wrap={false}>{endpoint}</Text>
          <TooltipIconButton
            icon={copyOutcomeIcon(outcomeFor())}
            label={copyLabel(outcomeFor(), t('overview.quickConnect.copyEndpoint'))}
            onClick={() => copy(endpoint)}
          />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div className="flex flex-col gap-0.5 rounded-md border border-[var(--winui-card-stroke-default)] px-3 py-2">
          <Text size={100} className="text-fui-fg3">{t('overview.quickConnect.activeKeys')}</Text>
          <Text size={400} weight="semibold" className="font-mono tabular-nums">
            {activeKeysCount === null ? '—' : formatCount(activeKeysCount, locale)}
          </Text>
        </div>
        <div className="flex flex-col gap-0.5 rounded-md border border-[var(--winui-card-stroke-default)] px-3 py-2">
          <Text size={100} className="text-fui-fg3">{t('overview.quickConnect.availableModels')}</Text>
          <Text size={400} weight="semibold" className="font-mono tabular-nums">
            {availableModelsCount === null ? '—' : formatCount(availableModelsCount, locale)}
          </Text>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        {quickLinks.map(link => {
          const Icon = link.icon;
          return (
            <Link
              className="flex items-center gap-2 rounded-md border border-[var(--winui-card-stroke-default)] px-2.5 py-2 text-[13px] text-fui-fg1 hover:bg-[var(--winui-subtle-fill-secondary)] transition-colors no-underline"
              key={link.to}
              to={link.to}
            >
              <Icon aria-hidden="true" className="text-fui-fg3 flex-none" />
              <span className="truncate">{link.label}</span>
            </Link>
          );
        })}
      </div>
    </Panel>
  );
}
