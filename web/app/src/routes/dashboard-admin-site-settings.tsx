import {
  ArrowDownload24Regular,
  Calendar24Regular,
  Clipboard24Regular,
  Delete24Regular,
  Globe24Regular,
  History24Regular,
  Megaphone24Regular,
  TextEditStyle24Regular,
} from '@fluentui/react-icons';
import { zodResolver } from '@hookform/resolvers/zod';
import { useEffect, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { z } from 'zod';

import { api, callApi } from '../api/client';
import { getClientSettings, putGlobalClientSettings } from '../api/client-settings';
import {
  cleanupRequestLogs,
  getRequestLogSettings,
  getSiteSettings,
  putRequestLogSettings,
  putSiteSettings,
  type RequestLogSettingsWire,
} from '../api/site-settings';
import { codexPreviewFromModelsResult, type CodexModelsPreview } from '../components/client-settings/codex-auto-approval-card';
import { ClientSettingsSection } from '../components/client-settings/section';
import { ClientSettingsSectionHeader } from '../components/client-settings/section-header';
import { useTranslation } from '../i18n/translation';
import { loadPage } from '../page-data';
import { useSiteSettingsStore } from '../stores/site-settings-store';
import { restartOnNewerData } from '../use-page-data';
import type { Route } from './+types/dashboard-admin-site-settings';
import { requireDashboardAdmin } from './guards';
import {
  MILLISECONDS_PER_DAY,
  REQUEST_LOG_RETENTION_MAX_DAYS,
  resolveClientSettings,
  type ClientSettingsOverrides,
} from '@floway-dev/gateway-contracts';
import {
  ConfirmDialog,
  Input,
  OutcomeMessageBar,
  PageHeader,
  Panel,
  SETTINGS_COLUMN_MAX_WIDTH_CLASS,
  SETTINGS_PAGE_CLASS,
  SETTINGS_SECTION_HEADER_CLASS,
  SectionHeader,
  SettingsCard,
  SettingsSwitch,
  Textarea,
  useOutcomeToasts,
} from '@floway-dev/web-ui';
import { Button, Field, Text } from '@floway-dev/web-winui';

// The gateway's siteSettingsBody and the site_settings column both enforce these
// bounds; a client that accepted more would only surface the server's rejection
// after a round trip.
const SITE_NAME_MAX_LENGTH = 64;
const SITE_ANNOUNCEMENT_MAX_LENGTH = 4000;

const DEFAULT_RESOLVED_CLIENT_SETTINGS = resolveClientSettings({});

interface LoaderData {
  siteName: string | null;
  announcement?: string | null;
  error: string | null;
  requestLogSettings?: RequestLogSettingsWire | null;
  requestLogSettingsError?: string | null;
  globalClientSettings: ClientSettingsOverrides | null;
  clientSettingsError: string | null;
  codexPreview?: CodexModelsPreview | undefined;
}

const loadPageData = async (): Promise<LoaderData> => {
  const [siteResult, requestLogResult, clientSettingsResult, modelsResult] = await Promise.all([
    getSiteSettings(),
    getRequestLogSettings(),
    getClientSettings(),
    callApi(() => api.api.models.$get({ query: {} })),
  ]);
  return {
    siteName: siteResult.error ? null : siteResult.data.site_name,
    announcement: siteResult.error ? null : (siteResult.data.announcement ?? null),
    error: siteResult.error ? siteResult.error.message : null,
    requestLogSettings: requestLogResult.error ? null : requestLogResult.data,
    requestLogSettingsError: requestLogResult.error ? requestLogResult.error.message : null,
    globalClientSettings: clientSettingsResult.error ? null : clientSettingsResult.data.global,
    clientSettingsError: clientSettingsResult.error ? clientSettingsResult.error.message : null,
    codexPreview: codexPreviewFromModelsResult(modelsResult),
  };
};

export async function clientLoader({ request }: Route.ClientLoaderArgs): Promise<LoaderData> {
  await requireDashboardAdmin();
  return await loadPage(request, loadPageData, { stored: true });
}

const siteNameSchema = z.object({
  siteName: z
    .string()
    .max(SITE_NAME_MAX_LENGTH, 'settings.site.validation.tooLong'),
  announcement: z
    .string()
    .max(SITE_ANNOUNCEMENT_MAX_LENGTH, 'settings.site.validation.announcementTooLong'),
});

type SiteNameFormValues = z.infer<typeof siteNameSchema>;

const parseDaysInput = (raw: string, allowBlank: boolean): { ok: true; value: number | null } | { ok: false } => {
  const trimmed = raw.trim();
  if (trimmed === '') return allowBlank ? { ok: true, value: null } : { ok: false };
  if (!/^\d+$/.test(trimmed)) return { ok: false };
  const n = Number(trimmed);
  if (!Number.isInteger(n) || n < 1 || n > REQUEST_LOG_RETENTION_MAX_DAYS) return { ok: false };
  return { ok: true, value: n };
};

export default restartOnNewerData(DashboardAdminSiteSettings);

function DashboardAdminSiteSettings({ loaderData }: Route.ComponentProps) {
  const { t } = useTranslation();
  const toasts = useOutcomeToasts();
  const setSiteSettings = useSiteSettingsStore(state => state.setSiteSettings);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const {
    control,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<SiteNameFormValues>({
    resolver: zodResolver(siteNameSchema),
    defaultValues: {
      siteName: loaderData.siteName ?? '',
      announcement: loaderData.announcement ?? '',
    },
  });

  useEffect(() => {
    reset({
      siteName: loaderData.siteName ?? '',
      announcement: loaderData.announcement ?? '',
    });
  }, [loaderData.announcement, loaderData.siteName, reset]);

  const initialLogSettings = loaderData.requestLogSettings ?? null;
  const [prevLogSettings, setPrevLogSettings] = useState(initialLogSettings);
  const [logEnabled, setLogEnabled] = useState(initialLogSettings?.enabled ?? true);
  const [logRetentionDays, setLogRetentionDays] = useState(
    initialLogSettings?.retention_days == null ? '' : String(initialLogSettings.retention_days),
  );
  const [logRecordIp, setLogRecordIp] = useState(initialLogSettings?.record_ip ?? true);
  const [logMaxRangeDays, setLogMaxRangeDays] = useState(
    String(initialLogSettings?.user_max_range_days ?? 90),
  );
  const [logUserExport, setLogUserExport] = useState(initialLogSettings?.user_export_enabled ?? true);
  const [logSaving, setLogSaving] = useState(false);
  const [logSaveError, setLogSaveError] = useState<string | null>(null);
  const [logRetentionError, setLogRetentionError] = useState<string | null>(null);
  const [logMaxRangeError, setLogMaxRangeError] = useState<string | null>(null);

  const [cleanupDays, setCleanupDays] = useState('30');
  const [cleanupDaysError, setCleanupDaysError] = useState<string | null>(null);
  const [cleanupConfirmOpen, setCleanupConfirmOpen] = useState(false);
  const [cleaningUp, setCleaningUp] = useState(false);

  if (prevLogSettings !== initialLogSettings) {
    setPrevLogSettings(initialLogSettings);
    if (initialLogSettings) {
      setLogEnabled(initialLogSettings.enabled);
      setLogRetentionDays(initialLogSettings.retention_days == null ? '' : String(initialLogSettings.retention_days));
      setLogRecordIp(initialLogSettings.record_ip);
      setLogMaxRangeDays(String(initialLogSettings.user_max_range_days));
      setLogUserExport(initialLogSettings.user_export_enabled);
    }
  }

  const submit = async (values: SiteNameFormValues) => {
    if (saving) return;
    setSaving(true);
    setSaveError(null);
    const trimmedName = values.siteName.trim();
    const trimmedAnnouncement = values.announcement.trim();
    const result = await putSiteSettings({
      site_name: trimmedName === '' ? null : trimmedName,
      announcement: trimmedAnnouncement === '' ? null : trimmedAnnouncement,
    });
    setSaving(false);
    if (result.error) {
      setSaveError(result.error.message);
      return;
    }
    setSiteSettings({
      siteName: result.data.site_name,
      announcement: result.data.announcement ?? null,
    });
    reset({
      siteName: result.data.site_name ?? '',
      announcement: result.data.announcement ?? '',
    });
    toasts.succeed(t('settings.site.updated'));
  };

  const saveRequestLogs = async () => {
    if (logSaving) return;
    const retention = parseDaysInput(logRetentionDays, true);
    const maxRange = parseDaysInput(logMaxRangeDays, false);
    setLogRetentionError(retention.ok ? null : t('settings.site.requestLogs.invalidDays'));
    setLogMaxRangeError(maxRange.ok ? null : t('settings.site.requestLogs.invalidDays'));
    if (!retention.ok || !maxRange.ok || maxRange.value === null) return;

    setLogSaving(true);
    setLogSaveError(null);
    const result = await putRequestLogSettings({
      enabled: logEnabled,
      retention_days: retention.value,
      record_ip: logRecordIp,
      user_max_range_days: maxRange.value,
      user_export_enabled: logUserExport,
    });
    setLogSaving(false);
    if (result.error) {
      setLogSaveError(result.error.message);
      return;
    }
    setLogEnabled(result.data.enabled);
    setLogRetentionDays(result.data.retention_days == null ? '' : String(result.data.retention_days));
    setLogRecordIp(result.data.record_ip);
    setLogMaxRangeDays(String(result.data.user_max_range_days));
    setLogUserExport(result.data.user_export_enabled);
    toasts.succeed(t('settings.site.requestLogs.saved'));
  };

  const openCleanupConfirm = () => {
    const parsed = parseDaysInput(cleanupDays, false);
    if (!parsed.ok) {
      setCleanupDaysError(t('settings.site.requestLogs.invalidDays'));
      return;
    }
    setCleanupDaysError(null);
    setCleanupConfirmOpen(true);
  };

  const executeCleanup = async () => {
    const parsed = parseDaysInput(cleanupDays, false);
    if (!parsed.ok || parsed.value === null || cleaningUp) return;
    setCleaningUp(true);
    const cutoffMs = Date.now() - parsed.value * MILLISECONDS_PER_DAY;
    let totalDeleted = 0;
    try {
      for (let pass = 0; pass < 50; pass += 1) {
        const res = await cleanupRequestLogs({ before_ms: cutoffMs, limit: 1000 });
        if (res.error) {
          toasts.fail(res.error.message);
          return;
        }
        totalDeleted += res.data.deleted;
        if (!res.data.hasMore) break;
      }
      if (totalDeleted > 0) {
        toasts.succeed(t('settings.site.requestLogs.cleanupDone', { count: totalDeleted }));
      } else {
        toasts.succeed(t('settings.site.requestLogs.cleanupNone'));
      }
    } finally {
      setCleaningUp(false);
      setCleanupConfirmOpen(false);
    }
  };

  return (
    <section className={`dashboard-page ${SETTINGS_COLUMN_MAX_WIDTH_CLASS}`}>
      <PageHeader className={SETTINGS_COLUMN_MAX_WIDTH_CLASS} title={t('settings.site.title')} />

      <div className={SETTINGS_PAGE_CLASS}>
        <div className={SETTINGS_SECTION_HEADER_CLASS}><SectionHeader level={4} title={t('settings.site.general')} /></div>
        {loaderData.error
          ? <OutcomeMessageBar>{loaderData.error}</OutcomeMessageBar>
          : <form className="grid gap-1" onSubmit={event => void handleSubmit(submit)(event)}>
              <SettingsCard
                action={<div className="w-[240px] max-w-full">
                  <Controller
                    control={control}
                    name="siteName"
                    render={({ field }) => (
                      <Field
                        validationMessage={errors.siteName?.message ? t(errors.siteName.message, { max: SITE_NAME_MAX_LENGTH }) : undefined}
                        validationState={errors.siteName ? 'error' : 'none'}
                      >
                        <Input
                          {...field}
                          aria-label={t('settings.site.name')}
                          disabled={saving}
                          maxLength={SITE_NAME_MAX_LENGTH}
                          placeholder={t('settings.site.namePlaceholder')}
                        />
                      </Field>
                    )}
                  />
                </div>}
                description={t('settings.site.nameHint')}
                header={t('settings.site.name')}
                icon={<TextEditStyle24Regular />}
              />

              <Panel className="flex flex-col gap-3 !p-4">
                <div className="flex items-start gap-4">
                  <span aria-hidden="true" className="mt-0.5 flex-none text-fui-fg1">
                    <Megaphone24Regular />
                  </span>
                  <div className="flex flex-col gap-0.5 min-w-0">
                    <Text size={300} weight="semibold">{t('settings.site.announcement')}</Text>
                    <Text size={200} className="text-fui-fg3">{t('settings.site.announcementHint')}</Text>
                  </div>
                </div>
                <Controller
                  control={control}
                  name="announcement"
                  render={({ field }) => (
                    <Field
                      validationMessage={errors.announcement?.message ? t(errors.announcement.message, { max: SITE_ANNOUNCEMENT_MAX_LENGTH }) : undefined}
                      validationState={errors.announcement ? 'error' : 'none'}
                    >
                      <Textarea
                        {...field}
                        aria-label={t('settings.site.announcement')}
                        className="w-full"
                        disabled={saving}
                        maxLength={SITE_ANNOUNCEMENT_MAX_LENGTH}
                        placeholder={t('settings.site.announcementPlaceholder')}
                        rows={4}
                      />
                    </Field>
                  )}
                />
              </Panel>

              {saveError && <OutcomeMessageBar onDismiss={() => setSaveError(null)}>{saveError}</OutcomeMessageBar>}

              <div className="flex justify-start mt-3">
                <Button appearance="primary" disabledFocusable={saving} type="submit">
                  {t('settings.site.save')}
                </Button>
              </div>
            </form>}

        {loaderData.requestLogSettingsError ? (
          <>
            <div className={SETTINGS_SECTION_HEADER_CLASS}><SectionHeader level={4} title={t('settings.site.requestLogs.section')} /></div>
            <OutcomeMessageBar>{loaderData.requestLogSettingsError}</OutcomeMessageBar>
          </>
        ) : initialLogSettings !== null && (
          <>
            <div className={SETTINGS_SECTION_HEADER_CLASS}><SectionHeader level={4} title={t('settings.site.requestLogs.section')} /></div>
            <div className="grid gap-1">
              <SettingsCard
                action={
                  <SettingsSwitch
                    checked={logEnabled}
                    disabled={logSaving}
                    label={t('settings.site.requestLogs.enabledTitle')}
                    onChange={setLogEnabled}
                  />
                }
                description={t('settings.site.requestLogs.enabledHint')}
                header={t('settings.site.requestLogs.enabledTitle')}
                icon={<Clipboard24Regular />}
              />

              <SettingsCard
                action={
                  <div className="w-[180px] max-w-full">
                    <Field
                      validationMessage={logRetentionError ?? undefined}
                      validationState={logRetentionError ? 'error' : 'none'}
                    >
                      <Input
                        aria-label={t('settings.site.requestLogs.retentionTitle')}
                        disabled={logSaving}
                        placeholder={t('settings.site.requestLogs.retentionPlaceholder')}
                        value={logRetentionDays}
                        onChange={(_, data) => setLogRetentionDays(data.value)}
                      />
                    </Field>
                  </div>
                }
                description={t('settings.site.requestLogs.retentionHint')}
                header={t('settings.site.requestLogs.retentionTitle')}
                icon={<History24Regular />}
              />

              <SettingsCard
                action={
                  <SettingsSwitch
                    checked={logRecordIp}
                    disabled={logSaving}
                    label={t('settings.site.requestLogs.recordIpTitle')}
                    onChange={setLogRecordIp}
                  />
                }
                description={t('settings.site.requestLogs.recordIpHint')}
                header={t('settings.site.requestLogs.recordIpTitle')}
                icon={<Globe24Regular />}
              />

              <SettingsCard
                action={
                  <div className="w-[180px] max-w-full">
                    <Field
                      validationMessage={logMaxRangeError ?? undefined}
                      validationState={logMaxRangeError ? 'error' : 'none'}
                    >
                      <Input
                        aria-label={t('settings.site.requestLogs.userMaxRangeTitle')}
                        disabled={logSaving}
                        value={logMaxRangeDays}
                        onChange={(_, data) => setLogMaxRangeDays(data.value)}
                      />
                    </Field>
                  </div>
                }
                description={t('settings.site.requestLogs.userMaxRangeHint')}
                header={t('settings.site.requestLogs.userMaxRangeTitle')}
                icon={<Calendar24Regular />}
              />

              <SettingsCard
                action={
                  <SettingsSwitch
                    checked={logUserExport}
                    disabled={logSaving}
                    label={t('settings.site.requestLogs.userExportTitle')}
                    onChange={setLogUserExport}
                  />
                }
                description={t('settings.site.requestLogs.userExportHint')}
                header={t('settings.site.requestLogs.userExportTitle')}
                icon={<ArrowDownload24Regular />}
              />

              {logSaveError && <OutcomeMessageBar onDismiss={() => setLogSaveError(null)}>{logSaveError}</OutcomeMessageBar>}

              <div className="flex justify-start mt-3 mb-2">
                <Button appearance="primary" disabledFocusable={logSaving} onClick={() => void saveRequestLogs()}>
                  {t('settings.site.requestLogs.save')}
                </Button>
              </div>

              <SettingsCard
                action={
                  <div className="flex items-start gap-2">
                    <div className="w-[110px]">
                      <Field
                        validationMessage={cleanupDaysError ?? undefined}
                        validationState={cleanupDaysError ? 'error' : 'none'}
                      >
                        <Input
                          aria-label={t('settings.site.requestLogs.cleanupDaysLabel')}
                          disabled={cleaningUp}
                          value={cleanupDays}
                          onChange={(_, data) => setCleanupDays(data.value)}
                        />
                      </Field>
                    </div>
                    <Button appearance="secondary" disabledFocusable={cleaningUp} onClick={openCleanupConfirm}>
                      {t('settings.site.requestLogs.cleanupAction')}
                    </Button>
                  </div>
                }
                description={t('settings.site.requestLogs.cleanupHint')}
                header={t('settings.site.requestLogs.cleanupTitle')}
                icon={<Delete24Regular />}
              />
            </div>

            <ConfirmDialog
              actionIntent="danger"
              actionLabel={t('settings.site.requestLogs.cleanupAction')}
              busy={cleaningUp}
              message={t('settings.site.requestLogs.cleanupConfirmBody', { days: cleanupDays })}
              onCancel={() => setCleanupConfirmOpen(false)}
              onConfirm={() => void executeCleanup()}
              onOpenChange={setCleanupConfirmOpen}
              open={cleanupConfirmOpen}
              title={t('settings.site.requestLogs.cleanupConfirmTitle')}
            />
          </>
        )}

        <ClientSettingsSectionHeader scope="global" />
        {loaderData.clientSettingsError
          ? <OutcomeMessageBar>{loaderData.clientSettingsError}</OutcomeMessageBar>
          : loaderData.globalClientSettings !== null && (
            <ClientSettingsSection
              codexPreview={loaderData.codexPreview}
              initialSettings={loaderData.globalClientSettings}
              onSave={async next => {
                const res = await putGlobalClientSettings(next);
                return res.error ? res : { data: res.data.global };
              }}
              parent={DEFAULT_RESOLVED_CLIENT_SETTINGS}
              scope="global"
            />
          )}
      </div>
    </section>
  );
}
