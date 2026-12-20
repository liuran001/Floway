import { describe, expect, test } from 'vitest';

import { cloudflareUpstreamRegistration } from '../src/registration.ts';
import { directFetcher } from '@floway-dev/http';
import type { UpstreamModelConfig, UpstreamRecord } from '@floway-dev/upstream';
import { stubUpstreamRuntimeRepo } from '@floway-dev/upstream/testing';

const models: UpstreamModelConfig[] = [
  {
    upstreamModelId: '@cf/meta/llama-3.1-8b-instruct',
    publicModelId: 'llama-public',
    kind: 'generation',
    endpoints: { openaiChatCompletions: {}, openaiResponses: {} },
    display_name: 'Llama Public',
    limits: { max_context_window_tokens: 128000 },
  },
  {
    upstreamModelId: '@cf/openai/whisper-large-v3-turbo',
    kind: 'transcription',
    endpoints: { openaiAudioTranscriptions: {} },
  },
];

const cloudflareRecord = (overrides: Partial<UpstreamRecord> = {}): UpstreamRecord & { readonly version: number } => {
  const config = { accountId: 'acct_123', apiKey: 'cf-key' };
  const { config: overrideConfig, ...rest } = overrides;
  return {
    id: 'up_cloudflare',
    kind: 'cloudflare',
    version: 1,
    name: 'Cloudflare Workers AI',
    enabled: true,
    usageRefreshIntervalMinutes: 0,
    sortOrder: 0,
    createdAt: '2026-05-21T00:00:00.000Z',
    updatedAt: '2026-05-21T00:00:00.000Z',
    state: null,
    optionOverrides: {},
    disabledPublicModelIds: [],
    proxyFallbackList: [],
    modelPrefix: null,
    hue: 210,
    ...rest,
    config: overrideConfig ?? config,
  };
};

describe('cloudflareUpstreamRegistration', () => {
  test('exposes the four Cloudflare pipelines', () => {
    expect(Object.keys(cloudflareUpstreamRegistration.pipelines).sort()).toEqual([
      'openaiAudioTranscriptions',
      'openaiChatCompletions',
      'openaiEmbeddings',
      'openaiResponses',
    ]);
  });

  test('projects manual models with resolved options', async () => {
    const record = cloudflareRecord({ optionOverrides: { vendorDialect: 'qwen' } });
    const projected = await cloudflareUpstreamRegistration.getModels(record, {
      fetcher: directFetcher,
      repo: stubUpstreamRuntimeRepo(),
      manualModels: models,
    });

    expect(projected.map(model => ({
      id: model.id,
      kind: model.kind,
      endpoints: model.endpoints,
      upstreamData: model.upstreamData,
      displayName: model.display_name,
    }))).toEqual([
      {
        id: 'llama-public',
        kind: 'generation',
        endpoints: { openaiChatCompletions: {}, openaiResponses: {} },
        upstreamData: { upstreamModelId: '@cf/meta/llama-3.1-8b-instruct' },
        displayName: 'Llama Public',
      },
      {
        id: '@cf/openai/whisper-large-v3-turbo',
        kind: 'transcription',
        endpoints: { openaiAudioTranscriptions: {} },
        upstreamData: { upstreamModelId: '@cf/openai/whisper-large-v3-turbo' },
        displayName: undefined,
      },
    ]);
    expect(projected[0]!.options.vendorDialect).toBe('qwen');
    expect(projected[0]!.limits.max_context_window_tokens).toBe(128000);
    expect(projected.every(model => model.opaqueBlobCompatibilityScope?.bindToUpstream === true)).toBe(true);
  });
});
