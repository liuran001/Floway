import { expect, test } from 'vitest';

import { cloudflareControlPlaneRegistration } from '../src/index.ts';
import type { UpstreamRecord } from '@floway-dev/upstream';
import {
  createUpstreamControlPlaneRegistry,
  validateCreateUpstreamBody,
  type BlueprintUpstreamRecordBase,
} from '@floway-dev/upstream-control-plane';

const timestamp = '2026-04-29T00:00:00.000Z';

const baseConfig = {
  accountId: 'acct_123',
  apiKey: 'cf-secret',
};

const manualModels = [{
  upstreamModelId: '@cf/meta/llama-3.1-8b-instruct',
  kind: 'generation' as const,
  endpoints: { openaiChatCompletions: {} },
}];

const createBody = (overrides: Record<string, unknown> = {}) => ({
  kind: 'cloudflare' as const,
  name: 'Cloudflare Workers AI',
  hue: 210,
  config: { ...baseConfig },
  manual_models: manualModels,
  proxy_fallback_list: [{ id: 'direct_fetch' }],
  ...overrides,
});

const buildCloudflareRecord = (config: Record<string, unknown>): UpstreamRecord => ({
  id: 'up_cloudflare_test',
  kind: 'cloudflare',
  name: 'Cloudflare Workers AI',
  enabled: true,
  usageRefreshIntervalMinutes: 0,
  sortOrder: 0,
  createdAt: timestamp,
  updatedAt: timestamp,
  optionOverrides: {},
  disabledPublicModelIds: [],
  proxyFallbackList: [{ id: 'direct_fetch' }],
  modelPrefix: null,
  hue: 210,
  config,
  state: null,
});

const serializeBase = (record: UpstreamRecord): BlueprintUpstreamRecordBase & { hue: number } => ({
  id: record.id,
  name: record.name,
  enabled: record.enabled,
  usage_refresh_interval_minutes: record.usageRefreshIntervalMinutes,
  sort_order: record.sortOrder,
  created_at: record.createdAt,
  updated_at: record.updatedAt,
  option_overrides: record.optionOverrides,
  option_defaults: cloudflareControlPlaneRegistration.runtime.defaultOptions,
  disabled_public_model_ids: [...record.disabledPublicModelIds],
  proxy_fallback_list: [...record.proxyFallbackList],
  model_prefix: record.modelPrefix,
  hue: record.hue,
});

const blueprintBase = (): BlueprintUpstreamRecordBase => {
  const { hue: _hue, ...base } = serializeBase(buildCloudflareRecord(baseConfig));
  return base;
};

test('Cloudflare registration validates, redacts, and blueprints config and manual_models', () => {
  const registry = createUpstreamControlPlaneRegistry([cloudflareControlPlaneRegistration]);

  expect(validateCreateUpstreamBody(registry, createBody({ manual_models: [] })).ok).toBe(false);
  expect(validateCreateUpstreamBody(registry, createBody({ config: { ...baseConfig, accountId: '' } })).ok).toBe(false);

  const parsed = validateCreateUpstreamBody(registry, createBody());
  expect(parsed.ok).toBe(true);
  if (!parsed.ok) return;
  const normalized = cloudflareControlPlaneRegistration.normalizeConfig(buildCloudflareRecord(parsed.data.config as Record<string, unknown>));
  const stored = buildCloudflareRecord(normalized as Record<string, unknown>);

  const redacted = cloudflareControlPlaneRegistration.serializeRedacted(serializeBase(stored), stored, manualModels);
  expect(redacted.config).toEqual({ accountId: 'acct_123', apiKeySet: true });
  expect(redacted.manual_models).toEqual(manualModels);

  const full = cloudflareControlPlaneRegistration.serializeFull(serializeBase(stored), stored, manualModels);
  expect(full.config).toEqual(baseConfig);

  const blueprint = cloudflareControlPlaneRegistration.serializeBlueprint(blueprintBase());
  expect(blueprint.kind).toBe('cloudflare');
  expect(blueprint.config).toEqual({ accountId: '', apiKey: '' });
  expect(blueprint.manual_models).toEqual([]);
  expect(blueprint.state).toBeNull();
});

test('Cloudflare registration rejects rerank and decision models', () => {
  const registry = createUpstreamControlPlaneRegistry([cloudflareControlPlaneRegistration]);
  for (const kind of ['rerank', 'decision'] as const) {
    const endpoints = kind === 'rerank' ? { rerank: {} } : { decision: {} };
    expect(validateCreateUpstreamBody(registry, createBody({
      manual_models: [{ upstreamModelId: 'model', kind, endpoints }],
    })).ok).toBe(false);
  }
});
