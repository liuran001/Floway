import type { InferResponseType } from 'hono/client';

import { api, callApi, type ApiResult } from './client';
import type { RequestLogCleanupResponse } from '@floway-dev/gateway-contracts';

export type SiteSettings = InferResponseType<(typeof api.api)['site-settings']['$get'], 200>;
export type SystemStatus = InferResponseType<(typeof api.api)['system']['status']['$get'], 200>;

export interface RequestLogSettingsWire {
  enabled: boolean;
  retention_days: number | null;
  record_ip: boolean;
  user_max_range_days: number;
  user_export_enabled: boolean;
}

export const getSiteSettings = (): Promise<ApiResult<SiteSettings>> =>
  callApi(() => api.api['site-settings'].$get());

export const putSiteSettings = (body: {
  site_name: string | null;
  announcement: string | null;
}): Promise<ApiResult<SiteSettings>> =>
  callApi(() => api.api['site-settings'].$put({ json: body }));

export const getSystemStatus = (): Promise<ApiResult<SystemStatus>> =>
  callApi(() => api.api.system.status.$get());

export const getRequestLogSettings = (): Promise<ApiResult<RequestLogSettingsWire>> =>
  callApi(() => api.api['site-settings']['request-logs'].$get());

export const putRequestLogSettings = (body: RequestLogSettingsWire): Promise<ApiResult<RequestLogSettingsWire>> =>
  callApi(() => api.api['site-settings']['request-logs'].$put({ json: body }));

export const cleanupRequestLogs = (body: { before_ms: number; limit?: number }): Promise<ApiResult<RequestLogCleanupResponse>> =>
  callApi(() => api.api['request-logs'].cleanup.$post({ json: body }));
