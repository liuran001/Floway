import { authFetch } from './auth-fetch';
import { abortOptions, api, callApi, type ApiResult } from './client';
import type {
  RequestLogDetail,
  RequestLogListResponse,
  RequestLogOperation,
  RequestLogOutcome,
  RequestLogStats,
} from '@floway-dev/gateway-contracts';

export interface RequestLogsQueryParams {
  view?: 'all' | 'self' | undefined;
  start_ms?: number | undefined;
  end_ms?: number | undefined;
  user_id?: number | undefined;
  key_id?: string | undefined;
  upstream_id?: string | undefined;
  model?: string | undefined;
  operation?: RequestLogOperation | undefined;
  outcome?: RequestLogOutcome | undefined;
  failures?: boolean | undefined;
  q?: string | undefined;
  before?: string | undefined;
  page?: number | undefined;
  limit?: number | undefined;
  include_facets?: boolean | undefined;
}

const serializeQuery = (params: RequestLogsQueryParams): Record<string, string> => {
  const query: Record<string, string> = {};
  if (params.view !== undefined) query.view = params.view;
  if (params.start_ms !== undefined) query.start_ms = String(params.start_ms);
  if (params.end_ms !== undefined) query.end_ms = String(params.end_ms);
  if (params.user_id !== undefined) query.user_id = String(params.user_id);
  if (params.key_id !== undefined && params.key_id.length > 0) query.key_id = params.key_id;
  if (params.upstream_id !== undefined && params.upstream_id.length > 0) query.upstream_id = params.upstream_id;
  if (params.model !== undefined && params.model.length > 0) query.model = params.model;
  if (params.operation !== undefined) query.operation = params.operation;
  if (params.outcome !== undefined) query.outcome = params.outcome;
  if (params.failures) query.failures = 'true';
  if (params.q !== undefined && params.q.length > 0) query.q = params.q;
  if (params.before !== undefined && params.before.length > 0) query.before = params.before;
  if (params.page !== undefined) query.page = String(params.page);
  if (params.limit !== undefined) query.limit = String(params.limit);
  if (params.include_facets) query.include_facets = 'true';
  return query;
};

export const fetchRequestLogs = (
  params: RequestLogsQueryParams,
  signal?: AbortSignal,
): Promise<ApiResult<RequestLogListResponse>> =>
  callApi(() => api.api['request-logs'].$get(
    { query: serializeQuery(params) },
    abortOptions(signal),
  ));

export const fetchRequestLogStats = (
  params: RequestLogsQueryParams,
  signal?: AbortSignal,
): Promise<ApiResult<RequestLogStats>> =>
  callApi(() => api.api['request-logs'].stats.$get(
    { query: serializeQuery(params) },
    abortOptions(signal),
  ));

export const fetchRequestLogDetail = (
  id: string,
  signal?: AbortSignal,
): Promise<ApiResult<RequestLogDetail>> =>
  callApi(() => api.api['request-logs'][':id'].$get(
    { param: { id } },
    abortOptions(signal),
  ));

export const downloadRequestLogsExport = async (params: RequestLogsQueryParams): Promise<void> => {
  const search = new URLSearchParams(serializeQuery(params));
  const response = await authFetch(`/api/request-logs/export?${search.toString()}`);
  if (!response.ok) {
    let message = `HTTP ${response.status}`;
    try {
      const parsed = await response.json() as { error?: string };
      if (parsed.error) message = parsed.error;
    } catch {
      // Keep status fallback when error response is non-JSON.
    }
    throw new Error(message);
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = `floway-request-logs-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.ndjson`;
    document.body.append(link);
    link.click();
    link.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
};
