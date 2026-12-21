import {
  ArrowDownloadRegular,
  ArrowResetRegular,
  EyeOffRegular,
  EyeRegular,
  SearchRegular,
} from '@fluentui/react-icons';
import { useState } from 'react';

import { useTranslation } from '../../i18n/translation';
import {
  REQUEST_LOG_OPERATIONS,
  type RequestLogFilterFacets,
  type RequestLogOperation,
} from '@floway-dev/gateway-contracts';
import { Dropdown, Input, TooltipIconButton } from '@floway-dev/web-ui';
import { Button, Option, Tab, TabList, Tooltip } from '@floway-dev/web-winui';

export type RequestLogRangePreset = '1h' | '24h' | '7d' | '30d' | 'all';
export type RequestLogStatusFilter = 'all' | 'ok' | 'failures';

export interface RequestLogsFilterState {
  view: 'all' | 'self';
  range: RequestLogRangePreset;
  userId: string;
  keyId: string;
  upstreamId: string;
  operation: string;
  q: string;
  statusFilter: RequestLogStatusFilter;
}

const ALL_VALUE = '__all__';

export function RequestLogsToolbar({
  canViewAll,
  isAdmin,
  canExport,
  exporting,
  facets,
  filters,
  sensitiveVisible,
  onChange,
  onReset,
  onExport,
  onToggleSensitive,
}: {
  canViewAll: boolean;
  isAdmin: boolean;
  canExport: boolean;
  exporting: boolean;
  facets: RequestLogFilterFacets | undefined;
  filters: RequestLogsFilterState;
  sensitiveVisible: boolean;
  onChange: (patch: Partial<RequestLogsFilterState>) => void;
  onReset: () => void;
  onExport: () => void;
  onToggleSensitive: () => void;
}) {
  const { t } = useTranslation();
  const [searchDraft, setSearchDraft] = useState(filters.q);
  const [prevQ, setPrevQ] = useState(filters.q);
  if (prevQ !== filters.q) {
    setPrevQ(filters.q);
    setSearchDraft(filters.q);
  }

  const rangeOptions: Array<{ value: RequestLogRangePreset; label: string }> = [
    { value: '1h', label: t('requests.logs.range.oneHour') },
    { value: '24h', label: t('requests.logs.range.oneDay') },
    { value: '7d', label: t('requests.logs.range.sevenDays') },
    { value: '30d', label: t('requests.logs.range.thirtyDays') },
    ...(isAdmin ? [{ value: 'all' as const, label: t('requests.logs.range.all') }] : []),
  ];

  const users = facets?.users ?? [];
  const keys = (facets?.keys ?? []).filter(k => filters.userId === '' || String(k.userId) === filters.userId);
  const upstreams = facets?.upstreams ?? [];

  const selectedRangeLabel = rangeOptions.find(opt => opt.value === filters.range)?.label ?? t('requests.logs.range.oneDay');
  const selectedUserLabel = filters.userId === ''
    ? t('requests.logs.filters.allUsers')
    : (users.find(u => String(u.id) === filters.userId)?.username ?? `#${filters.userId}`);
  const selectedKeyLabel = filters.keyId === ''
    ? t('requests.logs.filters.allKeys')
    : (() => {
        const key = keys.find(k => k.id === filters.keyId);
        return key ? `${key.name}${key.deleted ? ` (${t('requests.logs.badges.deletedKey')})` : ''}` : filters.keyId;
      })();
  const selectedUpstreamLabel = filters.upstreamId === ''
    ? t('requests.logs.filters.allUpstreams')
    : (upstreams.find(u => u.id === filters.upstreamId)?.name ?? filters.upstreamId);
  const selectedOperationLabel = filters.operation === ''
    ? t('requests.logs.filters.allOperations')
    : t(`requests.logs.operations.${filters.operation as RequestLogOperation}`);

  const hasActiveFilters =
    filters.userId !== ''
    || filters.keyId !== ''
    || filters.upstreamId !== ''
    || filters.operation !== ''
    || filters.q !== ''
    || filters.statusFilter !== 'all';

  return (
    <div className="flex flex-col gap-2.5 min-w-0">
      <div className="flex flex-wrap items-center gap-2 min-w-0">
        {canViewAll && (
          <TabList
            aria-label={t('requests.logs.scopeLabel')}
            selectedValue={filters.view}
            size="small"
            onTabSelect={(_, data) => {
              const nextView = data.value as 'all' | 'self';
              onChange({ view: nextView, userId: '', keyId: '' });
            }}
          >
            <Tab value="all">{t('requests.logs.scopeAll')}</Tab>
            <Tab value="self">{t('requests.logs.scopeSelf')}</Tab>
          </TabList>
        )}

        <Dropdown
          aria-label={t('requests.logs.range.label')}
          className="min-w-[124px]"
          selectedOptions={[filters.range]}
          value={selectedRangeLabel}
          onOptionSelect={(_, data) => {
            if (data.optionValue) onChange({ range: data.optionValue as RequestLogRangePreset });
          }}
        >
          {rangeOptions.map(opt => (
            <Option key={opt.value} text={opt.label} value={opt.value}>{opt.label}</Option>
          ))}
        </Dropdown>

        <form
          className="flex-1 min-w-[220px] max-w-[420px]"
          onSubmit={event => {
            event.preventDefault();
            onChange({ q: searchDraft.trim() });
          }}
        >
          <Input
            aria-label={t('requests.logs.filters.searchPlaceholder')}
            className="w-full"
            placeholder={t('requests.logs.filters.searchPlaceholder')}
            value={searchDraft}
            onChange={(_, data) => setSearchDraft(data.value)}
            contentAfter={
              <Tooltip content={t('requests.applyFilters')} relationship="label">
                <Button appearance="subtle" aria-label={t('requests.applyFilters')} icon={<SearchRegular />} size="small" type="submit" />
              </Tooltip>
            }
          />
        </form>

        <div className="ml-auto flex items-center gap-1.5">
          <TooltipIconButton
            icon={sensitiveVisible ? <EyeRegular /> : <EyeOffRegular />}
            label={sensitiveVisible ? t('requests.logs.actions.hideSensitive') : t('requests.logs.actions.showSensitive')}
            onClick={onToggleSensitive}
          />
          {canExport && (
            <Button
              appearance="subtle"
              disabledFocusable={exporting}
              icon={<ArrowDownloadRegular />}
              onClick={onExport}
            >
              {t('requests.logs.actions.exportNdjson')}
            </Button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 min-w-0">
        {filters.view === 'all' && users.length > 1 && (
          <Dropdown
            aria-label={t('requests.logs.filters.user')}
            className="min-w-[140px]"
            selectedOptions={[filters.userId || ALL_VALUE]}
            value={selectedUserLabel}
            onOptionSelect={(_, data) => {
              const nextUserId = data.optionValue === ALL_VALUE ? '' : (data.optionValue ?? '');
              onChange({ userId: nextUserId, keyId: '' });
            }}
          >
            <Option text={t('requests.logs.filters.allUsers')} value={ALL_VALUE}>
              {t('requests.logs.filters.allUsers')}
            </Option>
            {users.map(user => (
              <Option key={user.id} text={user.username} value={String(user.id)}>
                {user.username}
              </Option>
            ))}
          </Dropdown>
        )}

        {keys.length > 0 && (
          <Dropdown
            aria-label={t('requests.logs.filters.key')}
            className="min-w-[150px]"
            selectedOptions={[filters.keyId || ALL_VALUE]}
            value={selectedKeyLabel}
            onOptionSelect={(_, data) => {
              onChange({ keyId: data.optionValue === ALL_VALUE ? '' : (data.optionValue ?? '') });
            }}
          >
            <Option text={t('requests.logs.filters.allKeys')} value={ALL_VALUE}>
              {t('requests.logs.filters.allKeys')}
            </Option>
            {keys.map(key => {
              const label = `${key.name}${key.deleted ? ` (${t('requests.logs.badges.deletedKey')})` : ''}`;
              return <Option key={key.id} text={label} value={key.id}>{label}</Option>;
            })}
          </Dropdown>
        )}

        {isAdmin && upstreams.length > 0 && (
          <Dropdown
            aria-label={t('requests.logs.filters.upstream')}
            className="min-w-[150px]"
            selectedOptions={[filters.upstreamId || ALL_VALUE]}
            value={selectedUpstreamLabel}
            onOptionSelect={(_, data) => {
              onChange({ upstreamId: data.optionValue === ALL_VALUE ? '' : (data.optionValue ?? '') });
            }}
          >
            <Option text={t('requests.logs.filters.allUpstreams')} value={ALL_VALUE}>
              {t('requests.logs.filters.allUpstreams')}
            </Option>
            {upstreams.map(upstream => (
              <Option key={upstream.id} text={upstream.name} value={upstream.id}>
                {upstream.name}
              </Option>
            ))}
          </Dropdown>
        )}

        <Dropdown
          aria-label={t('requests.logs.filters.operation')}
          className="min-w-[130px]"
          selectedOptions={[filters.operation || ALL_VALUE]}
          value={selectedOperationLabel}
          onOptionSelect={(_, data) => {
            onChange({ operation: data.optionValue === ALL_VALUE ? '' : (data.optionValue ?? '') });
          }}
        >
          <Option text={t('requests.logs.filters.allOperations')} value={ALL_VALUE}>
            {t('requests.logs.filters.allOperations')}
          </Option>
          {REQUEST_LOG_OPERATIONS.map(op => {
            const label = t(`requests.logs.operations.${op}`);
            return <Option key={op} text={label} value={op}>{label}</Option>;
          })}
        </Dropdown>

        <TabList
          aria-label={t('requests.logs.filters.statusLabel')}
          selectedValue={filters.statusFilter}
          size="small"
          onTabSelect={(_, data) => {
            onChange({ statusFilter: data.value as RequestLogStatusFilter });
          }}
        >
          <Tab value="all">{t('requests.logs.filters.statusAll')}</Tab>
          <Tab value="ok">{t('requests.logs.filters.statusSucceeded')}</Tab>
          <Tab value="failures">{t('requests.logs.filters.statusFailed')}</Tab>
        </TabList>

        {hasActiveFilters && (
          <Button appearance="subtle" icon={<ArrowResetRegular />} size="small" onClick={onReset}>
            {t('requests.logs.filters.reset')}
          </Button>
        )}
      </div>
    </div>
  );
}
