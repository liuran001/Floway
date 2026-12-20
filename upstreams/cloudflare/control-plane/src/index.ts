import { z } from 'zod';

import type { UpstreamModelConfig } from '@floway-dev/upstream';
import {
  assertCloudflareUpstreamRecord,
  cloudflareUpstreamRegistration,
  validateCloudflareManualModels,
  type CloudflareUpstreamConfig as StoredCloudflareUpstreamConfig,
} from '@floway-dev/upstream-cloudflare';
import {
  cloneValue,
  defineUpstreamControlPlaneRegistration,
  hasSecret,
  statelessUpstream,
  upstreamModelSchema,
  type DashboardUpstreamRecordBase,
} from '@floway-dev/upstream-control-plane';

type CloudflareUpstreamConfig = Omit<StoredCloudflareUpstreamConfig, 'apiKey'> & {
  apiKey?: string;
  apiKeySet?: boolean;
};

export type CloudflareDashboardUpstreamRecord = DashboardUpstreamRecordBase & {
  kind: 'cloudflare';
  config: CloudflareUpstreamConfig;
  manual_models: UpstreamModelConfig[];
  state: null;
};

const cloudflareConfigSchema = z.object({
  accountId: z.string().min(1),
  apiKey: z.string().exactOptional(),
});

const cloudflareManualModelsSchema = z.array(upstreamModelSchema)
  .min(1, 'manual_models must be a non-empty array')
  .refine(models => models.every(model => model.kind !== 'rerank' && model.kind !== 'decision'), {
    message: 'rerank and decision models require a custom upstream',
  });

export const cloudflareControlPlaneRegistration = defineUpstreamControlPlaneRegistration<CloudflareDashboardUpstreamRecord>()({
  kind: 'cloudflare',
  runtime: cloudflareUpstreamRegistration,
  createBodyFields: {
    config: cloudflareConfigSchema,
    manual_models: cloudflareManualModelsSchema,
  },
  normalizeConfig: record => assertCloudflareUpstreamRecord(record).config,
  validateManualModels: validateCloudflareManualModels,
  serializeRedacted: (base, upstream, manualModels) => {
    const { config } = assertCloudflareUpstreamRecord(upstream);
    return {
      ...base,
      kind: 'cloudflare' as const,
      config: { accountId: config.accountId, apiKeySet: hasSecret(config.apiKey) },
      manual_models: cloneValue([...manualModels]),
      state: statelessUpstream(upstream),
    };
  },
  serializeFull: (base, upstream, manualModels) => {
    const { config } = assertCloudflareUpstreamRecord(upstream);
    return {
      ...base,
      kind: 'cloudflare' as const,
      config: cloneValue(config),
      manual_models: cloneValue([...manualModels]),
      state: statelessUpstream(upstream),
    };
  },
  serializeBlueprint: base => ({
    ...base,
    kind: 'cloudflare' as const,
    config: { accountId: '', apiKey: '' } satisfies StoredCloudflareUpstreamConfig,
    manual_models: [] as UpstreamModelConfig[],
    state: null,
  }),
});
