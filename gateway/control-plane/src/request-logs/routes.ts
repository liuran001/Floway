import type { Context } from 'hono';
import { stream } from 'hono/streaming';

import type {
  requestLogsCleanupBody,
  requestLogsListQuery,
} from '../schemas.ts';
import {
  loadMonitoringOverviewIdentity,
  type MonitoringOverviewIdentity,
} from '../shared/monitoring-overview.ts';
import {
  MILLISECONDS_PER_DAY,
  type RequestLogDetail,
  type RequestLogFilterFacets,
  type RequestLogListItem,
  type RequestLogListResponse,
  type RequestLogSettings,
  type RequestLogStats,
  type RequestLogCleanupResponse,
} from '@floway-dev/gateway-contracts';
import { getRepo, type HydratedRequestLog, type RequestLogFilter } from '@floway-dev/gateway-repo';
import type { CtxWithJson, CtxWithQuery } from '@floway-dev/gateway-runtime';

const DEFAULT_LIST_LIMIT = 50;
const EXPORT_BATCH_SIZE = 200;
const EXPORT_MAX_ROWS = 50_000;

const canViewAllUsers = (identity: MonitoringOverviewIdentity): boolean =>
  identity.actor.isAdmin
  || [...identity.visibleUserIds].some(id => id !== identity.actor.id);

const allowedUserIdsForView = (
  identity: MonitoringOverviewIdentity,
  requestedView: 'all' | 'self' | undefined,
): { readonly view: 'all' | 'self'; readonly allowedUserIds: readonly number[] | null; readonly canViewAll: boolean } => {
  const canViewAll = canViewAllUsers(identity);
  const effectiveView: 'all' | 'self' = requestedView === 'self' || !canViewAll ? 'self' : 'all';
  if (effectiveView === 'self') {
    return { view: 'self', allowedUserIds: [identity.actor.id], canViewAll };
  }
  if (identity.actor.isAdmin) {
    return { view: 'all', allowedUserIds: null, canViewAll };
  }
  const visible = new Set<number>([identity.actor.id, ...identity.visibleUserIds]);
  return { view: 'all', allowedUserIds: [...visible], canViewAll };
};

const enforceTimeRange = (
  isAdmin: boolean,
  settings: RequestLogSettings,
  startMs: number | undefined,
  endMs: number | undefined,
  nowMs: number,
  alwaysEnforceMaxRange: boolean,
): { readonly ok: true; readonly startMs: number | undefined; readonly endMs: number | undefined }
| { readonly ok: false; readonly error: string } => {
  if (startMs !== undefined && endMs !== undefined && startMs > endMs) {
    return { ok: false, error: 'start_ms must be less than or equal to end_ms' };
  }
  if (isAdmin && !alwaysEnforceMaxRange) {
    return { ok: true, startMs, endMs };
  }
  const maxRangeMs = settings.userMaxRangeDays * MILLISECONDS_PER_DAY;
  const effectiveEnd = endMs !== undefined ? Math.min(endMs, nowMs) : nowMs;
  if (startMs === undefined) {
    return { ok: true, startMs: effectiveEnd - maxRangeMs, endMs };
  }
  if (effectiveEnd - startMs > maxRangeMs) {
    return {
      ok: false,
      error: `Time range cannot exceed ${settings.userMaxRangeDays} days`,
    };
  }
  return { ok: true, startMs, endMs };
};

const projectListItem = (row: HydratedRequestLog, identity: MonitoringOverviewIdentity): RequestLogListItem => ({
  id: row.id,
  startedAt: row.startedAt,
  createdAt: row.createdAt,
  userId: row.userId,
  username: row.username,
  keyId: row.keyId,
  keyName: row.keyName,
  keyDeleted: row.keyDeleted,
  // Upstream identity is strictly admin-only; non-admin users never see upstream names.
  upstream: identity.actor.isAdmin ? row.upstream : null,
  method: row.method,
  path: row.path,
  operation: row.operation,
  requestedModel: row.requestedModel,
  model: row.model,
  targetApi: row.targetApi,
  isStream: row.isStream,
  status: row.status,
  outcome: row.outcome,
  durationMs: row.durationMs,
  ttftMs: row.ttftMs,
  tpotUs: row.tpotUs,
  inputTokens: row.inputTokens,
  outputTokens: row.outputTokens,
  cacheReadTokens: row.cacheReadTokens,
  cacheWriteTokens: row.cacheWriteTokens,
  cacheWrite1hTokens: row.cacheWrite1hTokens,
  costUsd: row.costUsd,
  errorSummary: row.errorSummary,
  hasDump: row.hasDump,
  // Payload dumps are strictly owner-only even when an admin views metadata.
  dumpAvailable: row.dumpAlive && row.userId === identity.actor.id,
  adminMeta: identity.actor.isAdmin ? row.adminMeta : null,
});

const projectDetail = (row: HydratedRequestLog, identity: MonitoringOverviewIdentity): RequestLogDetail => ({
  ...projectListItem(row, identity),
  usageDetail: row.usageDetail,
});

const buildFacets = async (
  identity: MonitoringOverviewIdentity,
  allowedUserIds: readonly number[] | null,
): Promise<RequestLogFilterFacets> => {
  const repo = getRepo();
  const allowedSet = allowedUserIds === null ? null : new Set(allowedUserIds);
  const allKeys = allowedSet === null
    ? await repo.apiKeys.listIncludingDeleted()
    : (await repo.apiKeys.listIncludingDeleted()).filter(key => allowedSet.has(key.userId));
  const users = identity.users
    .filter(user => allowedSet === null || allowedSet.has(user.id))
    .map(user => ({ id: user.id, username: user.username }))
    .sort((left, right) => left.username.localeCompare(right.username));
  const keys = allKeys
    .map(key => ({
      id: key.id,
      name: key.name,
      userId: key.userId,
      deleted: key.deletedAt !== null,
    }))
    .sort((left, right) => left.name.localeCompare(right.name));
  const upstreams = identity.actor.isAdmin
    ? identity.upstreams
        .map(upstream => ({ id: upstream.id, name: upstream.name, hue: upstream.hue }))
        .sort((left, right) => left.name.localeCompare(right.name))
    : [];
  return { users, keys, upstreams };
};

type ResolvedRequestLogFilter =
  | {
    readonly ok: true;
    readonly identity: MonitoringOverviewIdentity;
    readonly settings: RequestLogSettings;
    readonly filter: RequestLogFilter;
    readonly canViewAll: boolean;
    readonly view: 'all' | 'self';
    readonly allowedUserIds: readonly number[] | null;
    readonly nowMs: number;
  }
  | { readonly ok: false; readonly status: 400 | 403; readonly error: string };

const resolveRequestLogFilter = async (
  c: CtxWithQuery<typeof requestLogsListQuery>,
  opts: { readonly enforceMaxRangeForAdmin?: boolean } = {},
): Promise<ResolvedRequestLogFilter> => {
  const query = c.req.valid('query');
  const nowMs = Date.now();
  const [identity, siteSettings] = await Promise.all([
    loadMonitoringOverviewIdentity(c),
    getRepo().siteSettings.get(),
  ]);
  const settings = siteSettings.requestLogs;
  const scoped = allowedUserIdsForView(identity, query.view);

  const range = enforceTimeRange(
    identity.actor.isAdmin,
    settings,
    query.start_ms,
    query.end_ms,
    nowMs,
    opts.enforceMaxRangeForAdmin === true,
  );
  if (!range.ok) {
    return { ok: false, status: 400, error: range.error };
  }

  if (query.user_id !== undefined && scoped.allowedUserIds !== null && !scoped.allowedUserIds.includes(query.user_id)) {
    return { ok: false, status: 403, error: 'You do not have permission to view request logs for this user.' };
  }

  if (query.key_id !== undefined && !identity.actor.isAdmin) {
    const key = await getRepo().apiKeys.getById(query.key_id);
    if (key === null || (scoped.allowedUserIds !== null && !scoped.allowedUserIds.includes(key.userId))) {
      return { ok: false, status: 403, error: 'You do not have permission to view request logs for this API key.' };
    }
  }

  if (query.upstream_id !== undefined && !identity.actor.isAdmin) {
    return { ok: false, status: 403, error: 'You do not have permission to filter by upstream.' };
  }

  const filter: RequestLogFilter = {
    allowedUserIds: scoped.allowedUserIds,
    ...(range.startMs !== undefined ? { startMs: range.startMs } : {}),
    ...(range.endMs !== undefined ? { endMs: range.endMs } : {}),
    ...(query.user_id !== undefined ? { userId: query.user_id } : {}),
    ...(query.key_id !== undefined ? { keyId: query.key_id } : {}),
    ...(query.upstream_id !== undefined ? { upstreamId: query.upstream_id } : {}),
    ...(query.model !== undefined ? { model: query.model } : {}),
    ...(query.operation !== undefined ? { operation: query.operation } : {}),
    ...(query.outcome !== undefined ? { outcome: query.outcome } : {}),
    ...(query.failures === 'true' ? { failuresOnly: true } : {}),
    ...(query.q !== undefined && query.q.length > 0 ? { q: query.q } : {}),
    includeUpstreamInSearch: identity.actor.isAdmin,
    includeAdminMetaInSearch: identity.actor.isAdmin,
  };

  return {
    ok: true,
    identity,
    settings,
    filter,
    canViewAll: scoped.canViewAll,
    view: scoped.view,
    allowedUserIds: scoped.allowedUserIds,
    nowMs,
  };
};

export const listRequestLogs = async (c: CtxWithQuery<typeof requestLogsListQuery>) => {
  const resolved = await resolveRequestLogFilter(c);
  if (!resolved.ok) return c.json({ error: resolved.error }, resolved.status);

  const query = c.req.valid('query');
  const limit = query.limit ?? DEFAULT_LIST_LIMIT;
  const pageNumber = query.before === undefined ? (query.page ?? 1) : 1;
  const offset = query.before === undefined && pageNumber > 1 ? (pageNumber - 1) * limit : undefined;
  const repo = getRepo();
  const [page, facets] = await Promise.all([
    repo.requestLogs.list({
      filter: resolved.filter,
      before: query.before,
      offset,
      limit,
      nowMs: resolved.nowMs,
    }),
    query.include_facets === 'true'
      ? buildFacets(resolved.identity, resolved.allowedUserIds)
      : Promise.resolve(undefined),
  ]);

  const response: RequestLogListResponse = {
    records: page.records.map(row => projectListItem(row, resolved.identity)),
    page: pageNumber,
    limit,
    hasMore: page.hasMore,
    nextBefore: page.nextBefore,
    canViewAll: resolved.canViewAll,
    isAdmin: resolved.identity.actor.isAdmin,
    userMaxRangeDays: resolved.settings.userMaxRangeDays,
    userExportEnabled: resolved.settings.userExportEnabled,
    ...(facets !== undefined ? { facets } : {}),
  };
  return c.json(response);
};

export const getRequestLogStats = async (c: CtxWithQuery<typeof requestLogsListQuery>) => {
  const resolved = await resolveRequestLogFilter(c);
  if (!resolved.ok) return c.json({ error: resolved.error }, resolved.status);

  const stats: RequestLogStats = await getRepo().requestLogs.stats(resolved.filter, resolved.nowMs);
  return c.json(stats);
};

export const getRequestLogDetail = async (c: Context) => {
  const id = c.req.param('id')!;
  const [identity, row] = await Promise.all([
    loadMonitoringOverviewIdentity(c),
    getRepo().requestLogs.getById(id),
  ]);
  if (row === null) return c.json({ error: 'Request log not found' }, 404);

  const visible = identity.actor.isAdmin
    || row.userId === identity.actor.id
    || identity.visibleUserIds.has(row.userId);
  if (!visible) return c.json({ error: 'Request log not found' }, 404);

  return c.json(projectDetail(row, identity));
};

export const exportRequestLogs = async (c: CtxWithQuery<typeof requestLogsListQuery>) => {
  const resolved = await resolveRequestLogFilter(c, { enforceMaxRangeForAdmin: true });
  if (!resolved.ok) return c.json({ error: resolved.error }, resolved.status);

  if (!resolved.identity.actor.isAdmin && !resolved.settings.userExportEnabled) {
    return c.json({ error: 'Request log export is disabled by the site administrator.' }, 403);
  }

  c.header('Content-Type', 'application/x-ndjson; charset=utf-8');
  c.header('Content-Disposition', 'attachment; filename="floway-request-logs.ndjson"');
  c.header('Cache-Control', 'no-store');

  return stream(c, async writer => {
    const repo = getRepo();
    let before: string | undefined;
    let written = 0;
    while (written < EXPORT_MAX_ROWS) {
      const page = await repo.requestLogs.list({
        filter: resolved.filter,
        before,
        limit: Math.min(EXPORT_BATCH_SIZE, EXPORT_MAX_ROWS - written),
        nowMs: resolved.nowMs,
        includeUsageDetail: true,
      });
      if (page.records.length === 0) break;
      for (const row of page.records) {
        const projected = projectDetail(row, resolved.identity);
        await writer.writeln(JSON.stringify(projected));
        written += 1;
      }
      if (!page.hasMore || page.nextBefore === null) break;
      before = page.nextBefore;
    }
  });
};

export const cleanupRequestLogs = async (c: CtxWithJson<typeof requestLogsCleanupBody>) => {
  const { before_ms, limit } = c.req.valid('json');
  const batchLimit = limit ?? 1000;
  const deleted = await getRepo().requestLogs.deleteBeforeBatch(before_ms, batchLimit);
  const response: RequestLogCleanupResponse = {
    deleted,
    hasMore: deleted === batchLimit,
  };
  return c.json(response);
};
