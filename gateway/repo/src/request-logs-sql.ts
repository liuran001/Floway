import type {
  HydratedRequestLog,
  RequestLogFilter,
  RequestLogListPage,
  RequestLogQuery,
  RequestLogsRepo,
} from './types.ts';
import { parseUpstreamHue, parseUpstreamKind } from './upstreams/parse.ts';
import {
  nanodollarsToDecimalUsd,
  type DumpTargetApi,
  type DumpUpstreamRef,
  type RequestLogAdminMeta,
  type RequestLogOperation,
  type RequestLogOutcome,
  type RequestLogRecord,
  type RequestLogStats,
  type RequestLogUsageDetail,
} from '@floway-dev/gateway-contracts';
import type { SqlDatabase } from '@floway-dev/platform';
import type { DecimalString } from '@floway-dev/pricing';

interface RequestLogSqlRow {
  id: string;
  started_at: number;
  created_at: number;
  user_id: number;
  key_id: string;
  upstream_id: string | null;
  method: string;
  path: string;
  operation: string;
  requested_model: string | null;
  model: string | null;
  target_api: string | null;
  is_stream: number;
  status: number | null;
  outcome: string;
  duration_ms: number;
  ttft_ms: number | null;
  tpot_us: number | null;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  cache_write_1h_tokens: number;
  cost_nanodollars: number | null;
  cost_usd: string | null;
  usage_detail_json: string | null;
  error_summary: string | null;
  admin_meta_json: string | null;
  has_dump: number;
  username: string | null;
  key_name: string | null;
  key_deleted_at: string | null;
  upstream_name: string | null;
  upstream_kind: string | null;
  upstream_hue: number | null;
  dump_alive: number;
}

const parseOptionalJson = <T>(raw: string | null): T | null => {
  if (raw === null || raw.length === 0) return null;
  return JSON.parse(raw) as T;
};

const hydrateUpstream = (row: Pick<RequestLogSqlRow, 'upstream_id' | 'upstream_name' | 'upstream_kind' | 'upstream_hue'>): DumpUpstreamRef | null => {
  if (row.upstream_id === null || row.upstream_name === null) return null;
  return {
    id: row.upstream_id,
    name: row.upstream_name,
    kind: parseUpstreamKind(row.upstream_id, row.upstream_kind),
    hue: parseUpstreamHue(row.upstream_id, row.upstream_hue),
  };
};

const hydrateRow = (row: RequestLogSqlRow): HydratedRequestLog => ({
  id: row.id,
  startedAt: row.started_at,
  createdAt: row.created_at,
  userId: row.user_id,
  keyId: row.key_id,
  upstreamId: row.upstream_id,
  method: row.method,
  path: row.path,
  operation: row.operation as RequestLogOperation,
  requestedModel: row.requested_model,
  model: row.model,
  targetApi: (row.target_api as DumpTargetApi | null) ?? null,
  isStream: row.is_stream === 1,
  status: row.status,
  outcome: row.outcome as RequestLogOutcome,
  durationMs: row.duration_ms,
  ttftMs: row.ttft_ms,
  tpotUs: row.tpot_us,
  inputTokens: row.input_tokens,
  outputTokens: row.output_tokens,
  cacheReadTokens: row.cache_read_tokens,
  cacheWriteTokens: row.cache_write_tokens,
  cacheWrite1hTokens: row.cache_write_1h_tokens,
  costNanodollars: row.cost_nanodollars,
  costUsd: row.cost_usd as DecimalString | null,
  usageDetail: parseOptionalJson<RequestLogUsageDetail>(row.usage_detail_json),
  errorSummary: row.error_summary,
  adminMeta: parseOptionalJson<RequestLogAdminMeta>(row.admin_meta_json),
  hasDump: row.has_dump === 1,
  username: row.username,
  keyName: row.key_name,
  keyDeleted: row.key_deleted_at !== null,
  upstream: hydrateUpstream(row),
  dumpAlive: row.dump_alive === 1,
});

const buildSelectHydrated = (includeUsageDetail: boolean): string => `
  SELECT
    r.id, r.started_at, r.created_at, r.user_id, r.key_id, r.upstream_id,
    r.method, r.path, r.operation, r.requested_model, r.model, r.target_api,
    r.is_stream, r.status, r.outcome, r.duration_ms, r.ttft_ms, r.tpot_us,
    r.input_tokens, r.output_tokens, r.cache_read_tokens, r.cache_write_tokens, r.cache_write_1h_tokens,
    r.cost_nanodollars, r.cost_usd, ${includeUsageDetail ? 'r.usage_detail_json' : 'NULL AS usage_detail_json'}, r.error_summary, r.admin_meta_json, r.has_dump,
    usr.username AS username,
    k.name AS key_name,
    k.deleted_at AS key_deleted_at,
    u.name AS upstream_name,
    u.kind AS upstream_kind,
    u.hue AS upstream_hue,
    CASE
      WHEN r.has_dump = 1
        AND k.deleted_at IS NULL
        AND k.dump_retention_seconds IS NOT NULL
        AND r.created_at >= ? - k.dump_retention_seconds * 1000
        AND EXISTS (SELECT 1 FROM dump_records d WHERE d.key_id = r.key_id AND d.id = r.id)
      THEN 1
      ELSE 0
    END AS dump_alive
  FROM request_logs r
  LEFT JOIN users usr ON usr.id = r.user_id
  LEFT JOIN api_keys k ON k.id = r.key_id
  LEFT JOIN upstreams u ON u.id = r.upstream_id
`;

const SELECT_LIST_HYDRATED = buildSelectHydrated(false);
const SELECT_DETAIL_HYDRATED = buildSelectHydrated(true);

const STATS_CACHE_TTL_MS = 30_000;
const STATS_CACHE_MIN_ROWS = 50_000;
const STATS_CACHE_MAX_ENTRIES = 64;
const STATS_CACHE_BUCKET_MS = 30_000;

const bucketTimestamp = (value: number | undefined): number | undefined =>
  value === undefined ? undefined : Math.floor(value / STATS_CACHE_BUCKET_MS) * STATS_CACHE_BUCKET_MS;

const statsCacheKeyFor = (filter: RequestLogFilter): string => JSON.stringify({
  allowedUserIds: filter.allowedUserIds,
  startMs: bucketTimestamp(filter.startMs),
  endMs: bucketTimestamp(filter.endMs),
  userId: filter.userId,
  keyId: filter.keyId,
  upstreamId: filter.upstreamId,
  model: filter.model,
  operation: filter.operation,
  outcome: filter.outcome,
  failuresOnly: filter.failuresOnly,
  q: filter.q,
  includeUpstreamInSearch: filter.includeUpstreamInSearch,
  includeAdminMetaInSearch: filter.includeAdminMetaInSearch,
});

const buildFilterClauses = (
  filter: RequestLogFilter,
  opts: { readonly includeTimeRange: boolean },
): { readonly empty: boolean; readonly conditions: string[]; readonly params: Array<string | number> } => {
  const conditions: string[] = [];
  const params: Array<string | number> = [];

  if (filter.allowedUserIds !== null) {
    if (filter.allowedUserIds.length === 0) {
      return { empty: true, conditions, params };
    }
    if (filter.allowedUserIds.length === 1) {
      conditions.push('r.user_id = ?');
      params.push(filter.allowedUserIds[0]!);
    } else {
      conditions.push('r.user_id IN (SELECT value FROM json_each(?))');
      params.push(JSON.stringify(filter.allowedUserIds));
    }
  }

  if (opts.includeTimeRange) {
    if (filter.startMs !== undefined) {
      conditions.push('r.created_at >= ?');
      params.push(filter.startMs);
    }
    if (filter.endMs !== undefined) {
      conditions.push('r.created_at <= ?');
      params.push(filter.endMs);
    }
  }

  if (filter.userId !== undefined) {
    conditions.push('r.user_id = ?');
    params.push(filter.userId);
  }
  if (filter.keyId !== undefined) {
    conditions.push('r.key_id = ?');
    params.push(filter.keyId);
  }
  if (filter.upstreamId !== undefined) {
    conditions.push('r.upstream_id = ?');
    params.push(filter.upstreamId);
  }
  if (filter.model !== undefined && filter.model.length > 0) {
    conditions.push("instr(lower(coalesce(r.model, '') || ' ' || coalesce(r.requested_model, '')), lower(?)) > 0");
    params.push(filter.model);
  }
  if (filter.operation !== undefined) {
    conditions.push('r.operation = ?');
    params.push(filter.operation);
  }
  if (filter.outcome !== undefined) {
    conditions.push('r.outcome = ?');
    params.push(filter.outcome);
  }
  if (filter.failuresOnly) {
    conditions.push("r.outcome != 'ok'");
  }
  if (filter.q !== undefined && filter.q.length > 0) {
    const upstreamExpr = filter.includeUpstreamInSearch ? " || ' ' || coalesce(u.name, '')" : '';
    const adminMetaExpr = filter.includeAdminMetaInSearch
      ? " || ' ' || coalesce(json_extract(r.admin_meta_json, '$.clientIp'), '') || ' ' || coalesce(json_extract(r.admin_meta_json, '$.upstreamRequestId'), '')"
      : '';
    conditions.push(
      `instr(lower(r.id || ' ' || r.path || ' ' || coalesce(r.model, '') || ' ' || coalesce(r.requested_model, '') || ' ' || coalesce(r.error_summary, '') || ' ' || coalesce(k.name, '') || ' ' || coalesce(usr.username, '') || ' ' || coalesce(CAST(r.status AS TEXT), '')${upstreamExpr}${adminMetaExpr}), lower(?)) > 0`,
    );
    params.push(filter.q);
  }

  return { empty: false, conditions, params };
};

interface RequestLogStatsRangeRow {
  total_requests: number;
  error_requests: number;
  total_input_tokens: number;
  total_output_tokens: number;
  total_cache_read_tokens: number;
  total_cache_write_tokens: number;
  total_cost_nanodollars: number;
}

export class SqlRequestLogsRepo implements RequestLogsRepo {
  private readonly statsCache = new Map<string, { expiresAt: number; row: RequestLogStatsRangeRow }>();

  constructor(private readonly db: SqlDatabase) {}

  async insert(record: RequestLogRecord): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO request_logs (
           id, started_at, created_at, user_id, key_id, upstream_id,
           method, path, operation, requested_model, model, target_api,
           is_stream, status, outcome, duration_ms, ttft_ms, tpot_us,
           input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cache_write_1h_tokens,
           cost_nanodollars, cost_usd, usage_detail_json, error_summary, admin_meta_json, has_dump
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        record.id,
        record.startedAt,
        record.createdAt,
        record.userId,
        record.keyId,
        record.upstreamId,
        record.method,
        record.path,
        record.operation,
        record.requestedModel,
        record.model,
        record.targetApi,
        record.isStream ? 1 : 0,
        record.status,
        record.outcome,
        record.durationMs,
        record.ttftMs,
        record.tpotUs,
        record.inputTokens,
        record.outputTokens,
        record.cacheReadTokens,
        record.cacheWriteTokens,
        record.cacheWrite1hTokens,
        record.costNanodollars,
        record.costUsd,
        record.usageDetail === null ? null : JSON.stringify(record.usageDetail),
        record.errorSummary,
        record.adminMeta === null ? null : JSON.stringify(record.adminMeta),
        record.hasDump ? 1 : 0,
      )
      .run();
  }

  async list(query: RequestLogQuery): Promise<RequestLogListPage> {
    const built = buildFilterClauses(query.filter, { includeTimeRange: true });
    if (built.empty) {
      return { records: [], hasMore: false, nextBefore: null };
    }
    const conditions = [...built.conditions];
    const params: Array<string | number> = [...built.params];

    if (query.before !== undefined) {
      const cursorRow = await this.db
        .prepare('SELECT created_at FROM request_logs WHERE id = ?')
        .bind(query.before)
        .first<{ created_at: number }>();
      if (cursorRow === null) {
        return { records: [], hasMore: false, nextBefore: null };
      }
      conditions.push('(r.created_at < ? OR (r.created_at = ? AND r.id < ?))');
      params.push(cursorRow.created_at, cursorRow.created_at, query.before);
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const fetchLimit = query.limit + 1;
    const offset = query.before === undefined && query.offset !== undefined && query.offset > 0
      ? Math.trunc(query.offset)
      : 0;
    const nowMs = query.nowMs ?? Date.now();
    const selectClause = query.includeUsageDetail === true ? SELECT_DETAIL_HYDRATED : SELECT_LIST_HYDRATED;
    const sql = offset > 0
      ? `${selectClause} ${where} ORDER BY r.created_at DESC, r.id DESC LIMIT ? OFFSET ?`
      : `${selectClause} ${where} ORDER BY r.created_at DESC, r.id DESC LIMIT ?`;
    const binds = offset > 0
      ? [nowMs, ...params, fetchLimit, offset]
      : [nowMs, ...params, fetchLimit];
    const { results } = await this.db
      .prepare(sql)
      .bind(...binds)
      .all<RequestLogSqlRow>();

    const hasMore = results.length > query.limit;
    const pageRows = hasMore ? results.slice(0, query.limit) : results;
    const records = pageRows.map(hydrateRow);
    return {
      records,
      hasMore,
      nextBefore: hasMore ? records.at(-1)?.id ?? null : null,
    };
  }

  async getById(id: string, nowMs = Date.now()): Promise<HydratedRequestLog | null> {
    const row = await this.db
      .prepare(`${SELECT_DETAIL_HYDRATED} WHERE r.id = ?`)
      .bind(nowMs, id)
      .first<RequestLogSqlRow>();
    return row === null ? null : hydrateRow(row);
  }

  async stats(filter: RequestLogFilter, nowMs = Date.now()): Promise<RequestLogStats> {
    const rangeBuilt = buildFilterClauses(filter, { includeTimeRange: true });
    if (rangeBuilt.empty) {
      return {
        totalRequests: 0,
        errorRequests: 0,
        totalInputTokens: 0,
        totalOutputTokens: 0,
        totalCacheReadTokens: 0,
        totalCacheWriteTokens: 0,
        totalCostNanodollars: 0,
        totalCostUsd: '0',
        rpm: 0,
        tpm: 0,
      };
    }

    const needsJoins = filter.q !== undefined && filter.q.length > 0;
    const joins = needsJoins
      ? 'LEFT JOIN users usr ON usr.id = r.user_id LEFT JOIN api_keys k ON k.id = r.key_id LEFT JOIN upstreams u ON u.id = r.upstream_id'
      : '';
    const rangeWhere = rangeBuilt.conditions.length > 0 ? `WHERE ${rangeBuilt.conditions.join(' AND ')}` : '';

    const rateBuilt = buildFilterClauses(filter, { includeTimeRange: false });
    const rateConditions = [...rateBuilt.conditions, 'r.created_at >= ?'];
    const rateParams: Array<string | number> = [...rateBuilt.params, nowMs - 60_000];
    const rateWhere = `WHERE ${rateConditions.join(' AND ')}`;

    const cacheKey = statsCacheKeyFor(filter);
    const cached = this.statsCache.get(cacheKey);
    const cachedRangeRow = cached !== undefined && cached.expiresAt > nowMs ? cached.row : null;

    const [rangeRow, rateRow] = await Promise.all([
      cachedRangeRow !== null
        ? Promise.resolve(cachedRangeRow)
        : this.db
            .prepare(
              `SELECT
                 COUNT(*) AS total_requests,
                 COALESCE(SUM(CASE WHEN r.outcome != 'ok' THEN 1 ELSE 0 END), 0) AS error_requests,
                 COALESCE(SUM(r.input_tokens), 0) AS total_input_tokens,
                 COALESCE(SUM(r.output_tokens), 0) AS total_output_tokens,
                 COALESCE(SUM(r.cache_read_tokens), 0) AS total_cache_read_tokens,
                 COALESCE(SUM(r.cache_write_tokens + r.cache_write_1h_tokens), 0) AS total_cache_write_tokens,
                 COALESCE(SUM(COALESCE(r.cost_nanodollars, 0)), 0) AS total_cost_nanodollars
               FROM request_logs r ${joins} ${rangeWhere}`,
            )
            .bind(...rangeBuilt.params)
            .first<RequestLogStatsRangeRow>(),
      this.db
        .prepare(
          `SELECT
             COUNT(*) AS rpm,
             COALESCE(SUM(r.input_tokens + r.output_tokens), 0) AS tpm
           FROM request_logs r ${joins} ${rateWhere}`,
        )
        .bind(...rateParams)
        .first<{ rpm: number; tpm: number }>(),
    ]);

    if (cachedRangeRow === null && rangeRow !== null && Number(rangeRow.total_requests) >= STATS_CACHE_MIN_ROWS) {
      if (this.statsCache.size >= STATS_CACHE_MAX_ENTRIES) {
        const oldestKey = this.statsCache.keys().next().value;
        if (oldestKey !== undefined) this.statsCache.delete(oldestKey);
      }
      this.statsCache.set(cacheKey, { expiresAt: nowMs + STATS_CACHE_TTL_MS, row: rangeRow });
    }

    const totalCostNanodollars = Number(rangeRow?.total_cost_nanodollars ?? 0);
    return {
      totalRequests: Number(rangeRow?.total_requests ?? 0),
      errorRequests: Number(rangeRow?.error_requests ?? 0),
      totalInputTokens: Number(rangeRow?.total_input_tokens ?? 0),
      totalOutputTokens: Number(rangeRow?.total_output_tokens ?? 0),
      totalCacheReadTokens: Number(rangeRow?.total_cache_read_tokens ?? 0),
      totalCacheWriteTokens: Number(rangeRow?.total_cache_write_tokens ?? 0),
      totalCostNanodollars,
      totalCostUsd: nanodollarsToDecimalUsd(totalCostNanodollars),
      rpm: Number(rateRow?.rpm ?? 0),
      tpm: Number(rateRow?.tpm ?? 0),
    };
  }

  async deleteBeforeBatch(cutoffMs: number, limit: number): Promise<number> {
    const deleted = await this.db
      .prepare(
        `DELETE FROM request_logs WHERE rowid IN (
           SELECT rowid FROM request_logs
           WHERE created_at < ?
           ORDER BY created_at, rowid
           LIMIT ?
         )
         RETURNING rowid`,
      )
      .bind(cutoffMs, limit)
      .all<{ rowid: number }>();
    if (deleted.results.length > 0) this.statsCache.clear();
    return deleted.results.length;
  }

  async countBefore(cutoffMs: number): Promise<number> {
    const row = await this.db
      .prepare('SELECT COUNT(*) AS count FROM request_logs WHERE created_at < ?')
      .bind(cutoffMs)
      .first<{ count: number }>();
    return Number(row?.count ?? 0);
  }

  async deleteAll(): Promise<void> {
    await this.db.prepare('DELETE FROM request_logs').run();
    this.statsCache.clear();
  }
}
