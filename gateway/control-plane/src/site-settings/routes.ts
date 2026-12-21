import type { requestLogSettingsBody, siteSettingsBody } from '../schemas.ts';
import { getRepo } from '@floway-dev/gateway-repo';
import { getRuntimeInfo, type AuthedContext, type CtxWithJson } from '@floway-dev/gateway-runtime';

interface NodeLikeProcess {
  readonly versions?: { readonly node?: unknown };
  readonly uptime?: () => number;
  readonly memoryUsage?: () => { readonly rss?: number; readonly heapUsed?: number };
}

const readProcessMetrics = (): {
  nodeVersion: string | null;
  uptimeSeconds: number | null;
  memoryRssBytes: number | null;
  heapUsedBytes: number | null;
} => {
  const proc = (globalThis as { process?: NodeLikeProcess }).process;
  if (!proc) {
    return { nodeVersion: null, uptimeSeconds: null, memoryRssBytes: null, heapUsedBytes: null };
  }
  const nodeVersion = typeof proc.versions?.node === 'string' ? proc.versions.node : null;
  const uptimeSeconds = typeof proc.uptime === 'function' ? Math.floor(proc.uptime()) : null;
  const mem = typeof proc.memoryUsage === 'function' ? proc.memoryUsage() : null;
  return {
    nodeVersion,
    uptimeSeconds,
    memoryRssBytes: typeof mem?.rss === 'number' ? mem.rss : null,
    heapUsedBytes: typeof mem?.heapUsed === 'number' ? mem.heapUsed : null,
  };
};

// Public by design: the sign-in page and its document title carry the site name
// before any credential exists, so this read cannot sit behind the admin gate
// that owns the write.
export const getSiteSettings = async (c: AuthedContext) => {
  const settings = await getRepo().siteSettings.get();
  return c.json({
    site_name: settings.siteName,
    announcement: settings.announcement,
  });
};

export const putSiteSettings = async (c: CtxWithJson<typeof siteSettingsBody>) => {
  const { site_name, announcement } = c.req.valid('json');
  const current = await getRepo().siteSettings.get();
  const nextAnnouncement = announcement === undefined ? current.announcement : announcement;
  await getRepo().siteSettings.save({
    ...current,
    siteName: site_name,
    announcement: nextAnnouncement,
  });
  return c.json({
    site_name,
    announcement: nextAnnouncement,
  });
};

export const getSystemStatus = async (c: AuthedContext) => {
  const repo = getRepo();
  const [upstreams, users, keys, settings] = await Promise.all([
    repo.upstreams.list(),
    repo.users.list(),
    repo.apiKeys.list(),
    repo.siteSettings.get(),
  ]);
  const runtimeInfo = getRuntimeInfo(c.req.raw);
  const proc = readProcessMetrics();
  return c.json({
    runtime: {
      kind: runtimeInfo.kind,
      location: runtimeInfo.runtimeLocation,
      nodeVersion: proc.nodeVersion,
      uptimeSeconds: proc.uptimeSeconds,
      memoryRssBytes: proc.memoryRssBytes,
      heapUsedBytes: proc.heapUsedBytes,
    },
    counts: {
      upstreamsTotal: upstreams.length,
      upstreamsEnabled: upstreams.filter(u => u.enabled).length,
      usersTotal: users.length,
      apiKeysActive: keys.filter(k => k.enabled && k.deletedAt === null).length,
    },
    requestLogs: {
      enabled: settings.requestLogs.enabled,
      retentionDays: settings.requestLogs.retentionDays,
      recordIp: settings.requestLogs.recordIp,
    },
  });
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
