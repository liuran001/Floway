import {
  DismissRegular,
  FullScreenMaximizeRegular,
  FullScreenMinimizeRegular,
} from '@fluentui/react-icons';
import { useEffect, useState } from 'react';

import { abortOptions, api, callApi } from '../../api/client';
import { fetchRequestLogDetail } from '../../api/request-logs';
import { useTranslation } from '../../i18n/translation';
import { ensureUpstreamKindsResolved } from '../../upstreams';
import { UpstreamBadge } from '../upstreams/upstream-kind-badge';
import { RequestDetailPanel } from './detail';
import { formatUsdCost } from './request-logs-stats';
import {
  collectKindFromTargetApi,
  collectStream,
  detectCollectKind,
  type CollectedStream,
} from './stream-render';
import type { DumpRecord, RequestLogDetail } from '@floway-dev/gateway-contracts';
import { useLocale } from '@floway-dev/web-i18n';
import { dateTime, formatBytes, formatCount, formatDuration, NO_READING, useMediaQuery } from '@floway-dev/web-lib';
import {
  EmptyState,
  HttpMethodBadge,
  HttpStatusBadge,
  OpenLinkLabel,
  OutcomeMessageBar,
  RouteLink,
  SectionHeader,
  StatusBadge,
  TooltipIconButton,
  copyOutcomeIcon,
  useCopyLabel,
  useCopyToClipboard,
} from '@floway-dev/web-ui';
import {
  Button,
  DrawerBody,
  DrawerHeader,
  DrawerHeaderTitle,
  OverlayDrawer,
  Spinner,
  Tab,
  TabList,
  Text,
} from '@floway-dev/web-winui';

interface LoadedDumpState {
  recordId: string;
  record: DumpRecord | null;
  collected: CollectedStream | null;
  upstreamCollected: CollectedStream | null;
  error: string | null;
}

const loadDumpForLog = async (
  keyId: string,
  recordId: string,
  signal: AbortSignal,
): Promise<LoadedDumpState> => {
  const result = await callApi(() => api.api.dump.keys[':keyId'].records[':recordId'].$get(
    { param: { keyId, recordId } },
    abortOptions(signal),
  ));
  if (signal.aborted) {
    return { recordId, record: null, collected: null, upstreamCollected: null, error: null };
  }
  const record = result.data ?? null;
  const collectKind = record ? detectCollectKind(record.meta.path) : null;
  const streamEvents = record?.response.body.type === 'stream' ? record.response.body.events : [];
  const collected = collectKind && streamEvents.length ? await collectStream(collectKind, streamEvents) : null;
  const upstreamCollectKind = record?.meta.targetApi ? collectKindFromTargetApi(record.meta.targetApi) : null;
  const upstreamStreamEvents = record?.response.upstream?.body.type === 'stream' ? record.response.upstream.body.events : [];
  const upstreamCollected = upstreamCollectKind && upstreamStreamEvents.length
    ? await collectStream(upstreamCollectKind, upstreamStreamEvents)
    : null;
  return {
    recordId,
    record,
    collected,
    upstreamCollected,
    error: result.error?.message ?? null,
  };
};

function CopyIdButton({ value }: { value: string }) {
  const { t } = useTranslation();
  const { copy, outcomeFor } = useCopyToClipboard();
  const copyLabel = useCopyLabel();
  return (
    <TooltipIconButton
      icon={copyOutcomeIcon(outcomeFor())}
      label={copyLabel(outcomeFor(), t('ui.copy.action'))}
      onClick={() => copy(value)}
    />
  );
}

function DetailRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 min-w-0">
      <Text size={100} className="text-fui-fg3">{label}</Text>
      <div className="text-[13px] break-all">{value}</div>
    </div>
  );
}

export type RequestLogDrawerTab = 'overview' | 'payload';

export function RequestLogDrawer({
  recordId,
  tab,
  expanded,
  dockedHeight,
  onTabChange,
  onToggleExpand,
  onClose,
}: {
  recordId: string | null;
  tab: RequestLogDrawerTab;
  expanded: boolean;
  dockedHeight?: string;
  onTabChange: (tab: RequestLogDrawerTab) => void;
  onToggleExpand: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const locale = useLocale();
  const narrow = useMediaQuery('(max-width: 900px)');
  const [detailState, setDetailState] = useState<{
    id: string | null;
    detail: RequestLogDetail | null;
    error: string | null;
  }>({ id: null, detail: null, error: null });
  const [dumpState, setDumpState] = useState<LoadedDumpState | null>(null);

  const [prevRecordId, setPrevRecordId] = useState<string | null>(recordId);
  if (prevRecordId !== recordId) {
    setPrevRecordId(recordId);
    setDumpState(null);
  }

  useEffect(() => {
    if (recordId === null) return;
    const controller = new AbortController();
    void fetchRequestLogDetail(recordId, controller.signal).then(async res => {
      if (res.data?.upstream) await ensureUpstreamKindsResolved([res.data.upstream.kind]);
      if (controller.signal.aborted) return;
      setDetailState({
        id: recordId,
        detail: res.data ?? null,
        error: res.error?.message ?? null,
      });
    });
    return () => controller.abort();
  }, [recordId]);

  useEffect(() => {
    if (narrow || recordId === null) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (expanded) onToggleExpand();
      else onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [expanded, narrow, onClose, onToggleExpand, recordId]);

  const detail = detailState.id === recordId ? detailState.detail : null;
  const detailError = detailState.id === recordId ? detailState.error : null;
  const detailLoading = recordId !== null && detailState.id !== recordId;

  useEffect(() => {
    if (tab !== 'payload' || !detail || !detail.dumpAvailable) return;
    if (dumpState?.recordId === detail.id) return;
    const controller = new AbortController();
    void loadDumpForLog(detail.keyId, detail.id, controller.signal).then(loaded => {
      if (controller.signal.aborted) return;
      setDumpState(loaded);
    });
    return () => controller.abort();
  }, [detail, dumpState?.recordId, tab]);

  const dumpLoading = tab === 'payload' && detail !== null && detail.dumpAvailable && dumpState?.recordId !== detail.id;

  const speedTps = detail?.tpotUs !== null && detail?.tpotUs !== undefined && detail.tpotUs > 0
    ? `${(1_000_000 / detail.tpotUs).toFixed(1)} tok/s`
    : null;

  const bodyContent = detailLoading ? (
    <div className="flex items-center justify-center p-12"><Spinner /></div>
  ) : detailError ? (
    <OutcomeMessageBar className="!m-4">{detailError}</OutcomeMessageBar>
  ) : !detail ? null : tab === 'overview' ? (
    <div className="p-5 flex flex-col gap-5 overflow-y-auto">
      <div className="flex flex-wrap items-center gap-2">
        <HttpMethodBadge method={detail.method} />
        {detail.status !== null && (
          <HttpStatusBadge severity={detail.outcome === 'ok' ? 'success' : detail.outcome === 'aborted' ? 'warning' : 'error'}>
            {detail.status}
          </HttpStatusBadge>
        )}
        <StatusBadge tone={detail.outcome === 'ok' ? 'success' : detail.outcome === 'aborted' ? 'warning' : 'danger'}>
          {t(`requests.logs.outcomes.${detail.outcome}`)}
        </StatusBadge>
        <Text size={300} className="font-mono font-medium">{detail.path}</Text>
      </div>

      {detail.errorSummary && (
        <OutcomeMessageBar>{detail.errorSummary}</OutcomeMessageBar>
      )}

      <div className="grid grid-cols-2 max-[640px]:grid-cols-1 gap-4 p-4 rounded-lg border border-[var(--winui-card-stroke-default)] bg-[var(--winui-layer-fill-default)]">
        <DetailRow
          label={t('requests.logs.drawer.requestId')}
          value={
            <span className="inline-flex items-center gap-1">
              <Text size={200} className="font-mono">{detail.id}</Text>
              <CopyIdButton value={detail.id} />
            </span>
          }
        />
        <DetailRow
          label={t('requests.logs.drawer.user')}
          value={detail.username ?? `#${detail.userId}`}
        />
        <DetailRow
          label={t('requests.logs.drawer.apiKey')}
          value={
            <span className="inline-flex items-center gap-1.5">
              <span>{detail.keyName ?? detail.keyId}</span>
              {detail.keyDeleted && <StatusBadge tone="neutral">{t('requests.logs.badges.deletedKey')}</StatusBadge>}
            </span>
          }
        />
        <DetailRow
          label={t('requests.logs.drawer.operation')}
          value={t(`requests.logs.operations.${detail.operation}`)}
        />
        <DetailRow
          label={t('requests.logs.drawer.startedAt')}
          value={dateTime(detail.startedAt, locale)}
        />
        <DetailRow
          label={t('requests.logs.drawer.completedAt')}
          value={dateTime(detail.createdAt, locale)}
        />
        <DetailRow
          label={t('requests.logs.drawer.requestedModel')}
          value={<span className="font-mono">{detail.requestedModel ?? NO_READING}</span>}
        />
        <DetailRow
          label={t('requests.logs.drawer.resolvedModel')}
          value={<span className="font-mono">{detail.model ?? NO_READING}</span>}
        />
        {detail.upstream && (
          <DetailRow
            label={t('requests.logs.drawer.upstream')}
            value={<UpstreamBadge upstream={detail.upstream} label={detail.upstream.name} />}
          />
        )}
        <DetailRow
          label={t('requests.logs.drawer.mode')}
          value={detail.isStream ? t('requests.logs.drawer.modeStream') : t('requests.logs.drawer.modeBuffered')}
        />
        <DetailRow
          label={t('requests.logs.drawer.duration')}
          value={<span className="font-mono tabular-nums">{formatDuration(detail.durationMs, locale)}</span>}
        />
        <DetailRow
          label={t('requests.logs.drawer.ttft')}
          value={<span className="font-mono tabular-nums">{detail.ttftMs !== null ? formatDuration(detail.ttftMs, locale) : NO_READING}</span>}
        />
        {speedTps !== null && (
          <DetailRow
            label={t('requests.logs.drawer.speed')}
            value={<span className="font-mono tabular-nums">{speedTps}</span>}
          />
        )}
        {detail.targetApi && (
          <DetailRow
            label={t('requests.logs.drawer.targetApi')}
            value={<span className="font-mono">{detail.targetApi}</span>}
          />
        )}
      </div>

      <div className="flex flex-col gap-2">
        <SectionHeader level={4} title={t('requests.logs.drawer.tokensSection')} />
        <div className="rounded-lg border border-[var(--winui-card-stroke-default)] overflow-hidden">
          <table className="w-full text-[13px] border-collapse">
            <thead>
              <tr className="border-b border-[var(--winui-divider-stroke-default)] text-fui-fg3 text-xs">
                <th className="text-left py-2 px-3 font-semibold">{t('requests.logs.drawer.metricCol')}</th>
                <th className="text-right py-2 px-3 font-semibold">{t('requests.logs.drawer.quantityCol')}</th>
                <th className="text-right py-2 px-3 font-semibold">{t('requests.logs.drawer.unitPriceCol')}</th>
                <th className="text-right py-2 px-3 font-semibold">{t('requests.logs.drawer.subtotalCol')}</th>
              </tr>
            </thead>
            <tbody>
              {detail.usageDetail && detail.usageDetail.metrics.length > 0 ? (
                detail.usageDetail.metrics.map((row, idx) => (
                  <tr key={`${row.metric}-${idx}`} className="border-b border-[var(--winui-divider-stroke-default)] font-mono tabular-nums">
                    <td className="py-2 px-3">{row.metric}</td>
                    <td className="py-2 px-3 text-right">{formatCount(Number(row.quantity), locale)}</td>
                    <td className="py-2 px-3 text-right text-fui-fg3">{row.unitPrice !== null ? `$${row.unitPrice}` : t('requests.logs.drawer.unpriced')}</td>
                    <td className="py-2 px-3 text-right">{formatUsdCost(row.cost)}</td>
                  </tr>
                ))
              ) : (
                <tr className="border-b border-[var(--winui-divider-stroke-default)] font-mono tabular-nums">
                  <td className="py-2 px-3">input / output</td>
                  <td className="py-2 px-3 text-right">{formatCount(detail.inputTokens, locale)} / {formatCount(detail.outputTokens, locale)}</td>
                  <td className="py-2 px-3 text-right text-fui-fg3">{NO_READING}</td>
                  <td className="py-2 px-3 text-right">{formatUsdCost(detail.costUsd)}</td>
                </tr>
              )}
              <tr className="font-semibold">
                <td className="py-2 px-3" colSpan={3}>
                  {t('requests.logs.drawer.totalCost')}
                  {detail.usageDetail?.serviceTier ? ` (${detail.usageDetail.serviceTier})` : ''}
                </td>
                <td className="py-2 px-3 text-right font-mono tabular-nums">{formatUsdCost(detail.costUsd)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {detail.adminMeta !== null && (
        <div className="flex flex-col gap-2">
          <SectionHeader level={4} title={t('requests.logs.drawer.adminSection')} />
          <div className="grid grid-cols-2 max-[640px]:grid-cols-1 gap-4 p-4 rounded-lg border border-[var(--winui-card-stroke-default)] bg-[var(--winui-layer-fill-default)]">
            <DetailRow
              label={t('requests.logs.drawer.clientIp')}
              value={<Text size={200} className="font-mono">{detail.adminMeta.clientIp ?? NO_READING}</Text>}
            />
            <DetailRow
              label={t('requests.logs.drawer.runtimeLocation')}
              value={<Text size={200} className="font-mono">{detail.adminMeta.runtimeLocation ?? NO_READING}</Text>}
            />
            <DetailRow
              label={t('requests.logs.drawer.upstreamRequestId')}
              value={<Text size={200} className="font-mono">{detail.adminMeta.upstreamRequestId ?? NO_READING}</Text>}
            />
            <DetailRow
              label={t('requests.logs.drawer.transferBytes')}
              value={
                <Text size={200} className="font-mono tabular-nums">
                  ↑ {detail.adminMeta.requestBytes !== undefined ? formatBytes(detail.adminMeta.requestBytes, locale) : NO_READING}
                  {' / '}
                  ↓ {detail.adminMeta.responseBytes !== undefined ? formatBytes(detail.adminMeta.responseBytes, locale) : NO_READING}
                </Text>
              }
            />
          </div>
          {detail.adminMeta.failoverAttempts && detail.adminMeta.failoverAttempts.length > 0 && (
            <div className="flex flex-col gap-1 p-3 rounded-lg border border-[var(--winui-card-stroke-default)]">
              <Text size={100} className="text-fui-fg3">{t('requests.logs.drawer.failoverAttempts')}</Text>
              {detail.adminMeta.failoverAttempts.map((attempt, index) => (
                <div key={`${attempt.upstreamId}-${index}`} className="flex items-center gap-2">
                  <Text size={200} className="font-mono">#{index + 1}</Text>
                  <Text size={200} className="font-mono">{attempt.upstreamId}</Text>
                  {attempt.status != null && (
                    <HttpStatusBadge severity={attempt.status >= 500 ? 'error' : 'warning'}>
                      {attempt.status}
                    </HttpStatusBadge>
                  )}
                  {attempt.error && <Text size={200} className="text-fui-fg3 min-w-0" truncate wrap={false}>{attempt.error}</Text>}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  ) : detail.dumpAvailable ? (
    dumpLoading ? (
      <div className="flex items-center justify-center p-12"><Spinner /></div>
    ) : (
      <div className="flex-1 min-h-0 overflow-hidden">
        <RequestDetailPanel
          collected={dumpState?.collected ?? null}
          upstreamCollected={dumpState?.upstreamCollected ?? null}
          error={dumpState?.error ?? null}
          record={dumpState?.record ?? null}
          recordId={detail.id}
          retainLastRecord={false}
        />
      </div>
    )
  ) : detail.hasDump ? (
    <div className="p-8">
      <EmptyState
        align="start"
        title={t(detail.adminMeta !== null ? 'requests.logs.drawer.payloadOwnerOnlyTitle' : 'requests.logs.drawer.payloadExpiredTitle')}
        description={t(detail.adminMeta !== null ? 'requests.logs.drawer.payloadOwnerOnlyDescription' : 'requests.logs.drawer.payloadExpiredDescription')}
      />
    </div>
  ) : (
    <div className="p-8">
      <EmptyState
        action={
          <RouteLink to="/dashboard/services/api-keys">
            <OpenLinkLabel>{t('requests.apiKeysLink')}</OpenLinkLabel>
          </RouteLink>
        }
        align="start"
        title={t('requests.logs.drawer.payloadNotCapturedTitle')}
        description={t('requests.logs.drawer.payloadNotCapturedDescription')}
      />
    </div>
  );

  if (narrow) {
    return (
      <OverlayDrawer
        open={recordId !== null}
        position="end"
        size="full"
        onOpenChange={(_, data) => { if (!data.open) onClose(); }}
      >
        <DrawerHeader>
          <DrawerHeaderTitle
            action={
              <Button
                appearance="subtle"
                aria-label={t('requests.closeDetails')}
                icon={<DismissRegular />}
                onClick={onClose}
              />
            }
          >
            {t('requests.detailTitle')}
          </DrawerHeaderTitle>
          {detail && (
            <div className="pt-2">
              <TabList
                selectedValue={tab}
                size="small"
                onTabSelect={(_, data) => onTabChange(data.value as RequestLogDrawerTab)}
              >
                <Tab value="overview">{t('requests.logs.drawer.tabOverview')}</Tab>
                <Tab value="payload">{t('requests.logs.drawer.tabPayload')}</Tab>
              </TabList>
            </div>
          )}
        </DrawerHeader>

        <DrawerBody className="!p-0 min-h-0 flex flex-col">
          {bodyContent}
        </DrawerBody>
      </OverlayDrawer>
    );
  }

  if (recordId === null) return null;

  return (
    <aside
      aria-label={t('requests.detailTitle')}
      className={`${expanded ? 'flex-1 h-full min-h-0' : 'flex-none'} flex flex-col overflow-hidden rounded-lg border border-[var(--winui-card-stroke-default)] bg-fui-bg1 [box-shadow:0_-8px_24px_-6px_rgba(0,0,0,0.12)]`}
      style={expanded ? undefined : { height: dockedHeight ?? 'clamp(220px, 48%, calc(100% - 140px))' }}
    >
      <div className="flex items-center justify-between gap-3 px-4 py-2 border-b border-[var(--winui-divider-stroke-default)] bg-[var(--winui-layer-fill-default)] flex-none">
        <div className="flex items-center gap-3 min-w-0">
          <Text size={300} weight="semibold" className="flex-none">{t('requests.detailTitle')}</Text>
          {detail && (
            <>
              <TabList
                selectedValue={tab}
                size="small"
                onTabSelect={(_, data) => onTabChange(data.value as RequestLogDrawerTab)}
              >
                <Tab value="overview">{t('requests.logs.drawer.tabOverview')}</Tab>
                <Tab value="payload">{t('requests.logs.drawer.tabPayload')}</Tab>
              </TabList>
              <div className="hidden xl:flex items-center gap-1.5 min-w-0">
                <HttpMethodBadge method={detail.method} />
                {detail.status !== null && (
                  <HttpStatusBadge severity={detail.outcome === 'ok' ? 'success' : detail.outcome === 'aborted' ? 'warning' : 'error'}>
                    {detail.status}
                  </HttpStatusBadge>
                )}
                <Text size={200} className="font-mono text-fui-fg3 max-w-[260px]" truncate wrap={false}>
                  {detail.path}
                </Text>
              </div>
            </>
          )}
        </div>

        <div className="flex items-center gap-1 flex-none">
          <TooltipIconButton
            icon={expanded ? <FullScreenMinimizeRegular /> : <FullScreenMaximizeRegular />}
            label={expanded ? t('requests.logs.drawer.restore') : t('requests.logs.drawer.expand')}
            onClick={onToggleExpand}
          />
          <TooltipIconButton
            icon={<DismissRegular />}
            label={t('requests.closeDetails')}
            onClick={onClose}
          />
        </div>
      </div>

      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {bodyContent}
      </div>
    </aside>
  );
}
