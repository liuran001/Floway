import type { requestLogSettingsBody, siteSettingsBody } from '../schemas.ts';
import { getRepo } from '@floway-dev/gateway-repo';
import type { AuthedContext, CtxWithJson } from '@floway-dev/gateway-runtime';

// Public by design: the sign-in page and its document title carry the site name
// before any credential exists, so this read cannot sit behind the admin gate
// that owns the write.
export const getSiteSettings = async (c: AuthedContext) => {
  const settings = await getRepo().siteSettings.get();
  return c.json({ site_name: settings.siteName });
};

export const putSiteSettings = async (c: CtxWithJson<typeof siteSettingsBody>) => {
  const { site_name } = c.req.valid('json');
  const current = await getRepo().siteSettings.get();
  await getRepo().siteSettings.save({ ...current, siteName: site_name });
  return c.json({ site_name });
};

export const getRequestLogSettings = async (c: AuthedContext) => {
  const { requestLogs } = await getRepo().siteSettings.get();
  return c.json({
    enabled: requestLogs.enabled,
    retention_days: requestLogs.retentionDays,
    record_ip: requestLogs.recordIp,
    user_max_range_days: requestLogs.userMaxRangeDays,
    user_export_enabled: requestLogs.userExportEnabled,
  });
};

export const putRequestLogSettings = async (c: CtxWithJson<typeof requestLogSettingsBody>) => {
  const body = c.req.valid('json');
  const current = await getRepo().siteSettings.get();
  const next = {
    enabled: body.enabled,
    retentionDays: body.retention_days,
    recordIp: body.record_ip,
    userMaxRangeDays: body.user_max_range_days,
    userExportEnabled: body.user_export_enabled,
  };
  await getRepo().siteSettings.save({ ...current, requestLogs: next });
  return c.json({
    enabled: next.enabled,
    retention_days: next.retentionDays,
    record_ip: next.recordIp,
    user_max_range_days: next.userMaxRangeDays,
    user_export_enabled: next.userExportEnabled,
  });
};
