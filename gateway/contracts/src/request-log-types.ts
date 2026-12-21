import type { DumpTargetApi, DumpUpstreamRef } from './dump-types.ts';
import {
  addDecimalStrings,
  multiplyDecimalStrings,
  parseDecimalString,
  type BillingMetric,
  type DecimalString,
  type PricingSelector,
} from '@floway-dev/pricing';

export const REQUEST_LOG_OUTCOMES = [
  'ok',
  'upstream_error',
  'gateway_error',
  'failed',
  'aborted',
] as const;

export type RequestLogOutcome = (typeof REQUEST_LOG_OUTCOMES)[number];

export const REQUEST_LOG_OPERATIONS = [
  'chat',
  'completions',
  'embeddings',
  'images',
  'audio',
  'rerank',
  'decision',
  'search',
  'compact',
  'count_tokens',
  'unknown',
] as const;

export type RequestLogOperation = (typeof REQUEST_LOG_OPERATIONS)[number];

export const REQUEST_LOG_RETENTION_MAX_DAYS = 3650;
export const REQUEST_LOG_USER_MAX_RANGE_DEFAULT_DAYS = 90;

export interface RequestLogSettings {
  enabled: boolean;
  // null = retain forever (manual cleanup still available); positive integer = days.
  retentionDays: number | null;
  recordIp: boolean;
  userMaxRangeDays: number;
  userExportEnabled: boolean;
}

export const DEFAULT_REQUEST_LOG_SETTINGS: RequestLogSettings = {
  enabled: true,
  retentionDays: null,
  recordIp: true,
  userMaxRangeDays: REQUEST_LOG_USER_MAX_RANGE_DEFAULT_DAYS,
  userExportEnabled: true,
};

export interface RequestLogUsageMetric {
  metric: BillingMetric;
  quantity: DecimalString;
  unitPrice: DecimalString | null;
  cost: DecimalString | null;
}

export interface RequestLogUsageDetail {
  pricingSelector?: PricingSelector;
  serviceTier?: string | null;
  metrics: RequestLogUsageMetric[];
}

export interface RequestLogFailoverAttempt {
  upstreamId: string;
  status?: number | null;
  error?: string | null;
}

export interface RequestLogAdminMeta {
  clientIp?: string | null;
  runtimeLocation?: string | null;
  upstreamRequestId?: string | null;
  failoverAttempts?: RequestLogFailoverAttempt[];
  requestBytes?: number;
  responseBytes?: number;
}

export interface RequestLogRecord {
  id: string;
  startedAt: number;
  createdAt: number;
  userId: number;
  keyId: string;
  upstreamId: string | null;
  method: string;
  path: string;
  operation: RequestLogOperation;
  requestedModel: string | null;
  model: string | null;
  targetApi: DumpTargetApi | null;
  isStream: boolean;
  status: number | null;
  outcome: RequestLogOutcome;
  durationMs: number;
  ttftMs: number | null;
  tpotUs: number | null;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  cacheWrite1hTokens: number;
  costNanodollars: number | null;
  costUsd: DecimalString | null;
  usageDetail: RequestLogUsageDetail | null;
  errorSummary: string | null;
  adminMeta: RequestLogAdminMeta | null;
  hasDump: boolean;
}

export interface RequestLogListItem {
  id: string;
  startedAt: number;
  createdAt: number;
  userId: number;
  username: string | null;
  keyId: string;
  keyName: string | null;
  keyDeleted: boolean;
  upstream: DumpUpstreamRef | null;
  method: string;
  path: string;
  operation: RequestLogOperation;
  requestedModel: string | null;
  model: string | null;
  targetApi: DumpTargetApi | null;
  isStream: boolean;
  status: number | null;
  outcome: RequestLogOutcome;
  durationMs: number;
  ttftMs: number | null;
  tpotUs: number | null;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  cacheWrite1hTokens: number;
  costUsd: DecimalString | null;
  errorSummary: string | null;
  hasDump: boolean;
  dumpAvailable: boolean;
  adminMeta: RequestLogAdminMeta | null;
}

export interface RequestLogDetail extends RequestLogListItem {
  usageDetail: RequestLogUsageDetail | null;
}

export interface RequestLogStats {
  totalRequests: number;
  errorRequests: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCacheReadTokens: number;
  totalCacheWriteTokens: number;
  totalCostNanodollars: number;
  totalCostUsd: DecimalString;
  rpm: number;
  tpm: number;
}

export interface RequestLogFilterFacets {
  users: Array<{ id: number; username: string }>;
  keys: Array<{ id: string; name: string; userId: number; deleted: boolean }>;
  upstreams: Array<{ id: string; name: string; hue: number }>;
}

export interface RequestLogListResponse {
  records: RequestLogListItem[];
  page?: number;
  limit?: number;
  hasMore: boolean;
  nextBefore: string | null;
  canViewAll: boolean;
  isAdmin: boolean;
  userMaxRangeDays: number;
  userExportEnabled: boolean;
  facets?: RequestLogFilterFacets;
}

export interface RequestLogCleanupResponse {
  deleted: number;
  hasMore: boolean;
}

// Convert a canonical non-negative USD DecimalString to integer nanodollars
// (1e-9 USD) with exact decimal half-up rounding so SQLite/D1 SUM() stays
// lossless without IEEE-754 drift.
export const decimalUsdToNanodollars = (costUsd: DecimalString): number => {
  const canonical = parseDecimalString(costUsd, 'costUsd');
  const negative = canonical.startsWith('-');
  const unsigned = negative ? canonical.slice(1) : canonical;
  const dot = unsigned.indexOf('.');
  const intPart = dot === -1 ? unsigned : unsigned.slice(0, dot);
  const fracPart = dot === -1 ? '' : unsigned.slice(dot + 1);
  const padded = fracPart.padEnd(10, '0');
  const nanoDigits = padded.slice(0, 9);
  const roundDigit = Number(padded[9] ?? '0');
  let value = Number(intPart) * 1_000_000_000 + Number(nanoDigits);
  if (roundDigit >= 5) value += 1;
  return negative ? -value : value;
};

export const nanodollarsToDecimalUsd = (nanodollars: number): DecimalString => {
  const rounded = Math.round(nanodollars);
  if (!Number.isFinite(rounded) || rounded === 0) return '0';
  const negative = rounded < 0;
  const abs = Math.abs(rounded);
  const whole = Math.floor(abs / 1_000_000_000);
  const frac = String(abs % 1_000_000_000).padStart(9, '0').replace(/0+$/, '');
  const text = frac.length === 0 ? String(whole) : `${whole}.${frac}`;
  return (negative ? `-${text}` : text) as DecimalString;
};

export const computeUsageDetailCost = (
  metrics: readonly { metric: BillingMetric; quantity: DecimalString; unitPrice: DecimalString | null }[],
): {
  readonly pricedMetrics: RequestLogUsageMetric[];
  readonly totalCostUsd: DecimalString | null;
  readonly totalCostNanodollars: number | null;
} => {
  let totalCostUsd: DecimalString | null = null;
  const pricedMetrics: RequestLogUsageMetric[] = metrics.map(row => {
    if (row.unitPrice === null) {
      return { metric: row.metric, quantity: row.quantity, unitPrice: null, cost: null };
    }
    const cost = multiplyDecimalStrings(row.quantity, row.unitPrice);
    totalCostUsd = totalCostUsd === null ? cost : addDecimalStrings(totalCostUsd, cost);
    return { metric: row.metric, quantity: row.quantity, unitPrice: row.unitPrice, cost };
  });
  return {
    pricedMetrics,
    totalCostUsd,
    totalCostNanodollars: totalCostUsd === null ? null : decimalUsdToNanodollars(totalCostUsd),
  };
};
