import { assertCloudflareUpstreamRecord } from './config.ts';
import { CLOUDFLARE_DEFAULT_OPTIONS } from './defaults.ts';
import {
  publicModelId,
  resolveEffectiveOptions,
  type UpstreamModel,
  type UpstreamModelConfig,
  type UpstreamRecord,
} from '@floway-dev/upstream';
import { kindForEndpoints } from '@floway-dev/upstream-shared';

export const projectCloudflareModels = (
  record: UpstreamRecord,
  manualModels: readonly UpstreamModelConfig[],
): UpstreamModel[] => {
  const cloudflare = assertCloudflareUpstreamRecord(record);
  return manualModels.map(model => {
    const options = resolveEffectiveOptions(CLOUDFLARE_DEFAULT_OPTIONS, [cloudflare.optionOverrides, model.optionOverrides]);
    const endpoints = model.endpoints;
    const kind = kindForEndpoints(endpoints);
    return {
      id: publicModelId(model),
      upstreamModelId: model.upstreamModelId,
      limits: { ...(model.limits ?? {}) },
      ...(model.display_name !== undefined ? { display_name: model.display_name } : {}),
      ...(model.pricing ? { pricing: model.pricing } : {}),
      ...(kind === 'generation' && model.generation ? { generation: model.generation } : {}),
      kind,
      endpoints,
      upstreamData: { upstreamModelId: model.upstreamModelId },
      options,
      opaqueBlobCompatibilityScope: model.opaqueBlobCompatibilityScope ?? { bindToUpstream: true },
    };
  });
};
