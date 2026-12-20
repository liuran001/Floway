import { CLOUDFLARE_DEFAULT_OPTIONS } from './defaults.ts';
import { projectCloudflareModels } from './models.ts';
import { cloudflarePipelines } from './pipelines/index.ts';
import type { UpstreamRegistration } from '@floway-dev/upstream';

export const cloudflareUpstreamRegistration: UpstreamRegistration = {
  kind: 'cloudflare',
  defaultOptions: CLOUDFLARE_DEFAULT_OPTIONS,
  catalogMode: 'local-manual',
  pipelines: cloudflarePipelines,
  getModels: (record, { manualModels = [] }) => Promise.resolve(projectCloudflareModels(record, manualModels)),
  projectManualModels: projectCloudflareModels,
};
