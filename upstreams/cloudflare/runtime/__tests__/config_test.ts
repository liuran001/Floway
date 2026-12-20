import { expect, test } from 'vitest';

import {
  assertCloudflareUpstreamRecord,
  parseCloudflareUpstreamConfig,
  validateCloudflareManualModels,
} from '../src/config.ts';
import type { UpstreamRecord } from '@floway-dev/upstream';

const baseRecord: UpstreamRecord = {
  id: 'up_cloudflare',
  kind: 'cloudflare',
  name: 'Cloudflare Workers AI',
  enabled: true,
  usageRefreshIntervalMinutes: 0,
  sortOrder: 0,
  createdAt: '2026-05-21T00:00:00.000Z',
  updatedAt: '2026-05-21T00:00:00.000Z',
  config: {
    accountId: 'acct_123',
    apiKey: 'cf-key',
  },
  state: null,
  optionOverrides: {},
  disabledPublicModelIds: [],
  proxyFallbackList: [],
  modelPrefix: null,
  hue: 210,
};

test('parseCloudflareUpstreamConfig requires a non-empty safe accountId path segment and non-empty apiKey', () => {
  expect(parseCloudflareUpstreamConfig({ accountId: ' acct_123 ', apiKey: 'cf-key' })).toEqual({
    accountId: 'acct_123',
    apiKey: 'cf-key',
  });

  for (const accountId of ['', '   ', 'acct/123', 'acct?x', 'acct#x', 'acct 123', '../acct', 'acct.123', 42]) {
    expect(() => parseCloudflareUpstreamConfig({ accountId, apiKey: 'cf-key' })).toThrow();
  }
  for (const apiKey of ['', '   ', undefined, 42]) {
    expect(() => parseCloudflareUpstreamConfig({ accountId: 'acct_123', apiKey })).toThrow();
  }
  expect(() => parseCloudflareUpstreamConfig(null)).toThrow();
});

test('assertCloudflareUpstreamRecord rejects a different upstream kind', () => {
  expect(() => assertCloudflareUpstreamRecord({ ...baseRecord, kind: 'custom' })).toThrow('Expected cloudflare upstream record');
});

test('validateCloudflareManualModels requires models and rejects rerank/decision models', () => {
  expect(() => validateCloudflareManualModels([])).toThrow();
  expect(() => validateCloudflareManualModels([{
    upstreamModelId: 'reranker',
    kind: 'rerank',
    endpoints: { rerank: {} },
    rerankTarget: { protocol: 'cohere-v2' },
  }])).toThrow();
  expect(() => validateCloudflareManualModels([{
    upstreamModelId: 'decision',
    kind: 'decision',
    endpoints: { decision: {} },
  }])).toThrow();

  expect(validateCloudflareManualModels([{
    upstreamModelId: '@cf/meta/llama-3.1-8b-instruct',
    kind: 'generation',
    endpoints: { openaiChatCompletions: {} },
  }])).toHaveLength(1);
});
