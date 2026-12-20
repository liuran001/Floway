import cloudflareIconUrl from './assets/cloudflare-color.svg?no-inline';
import type { CloudflareDashboardUpstreamRecord } from '@floway-dev/upstream-cloudflare-control-plane';
import {
  trimApiKeyConfig,
  withApiKeyField,
  type UpstreamWebRegistration,
} from '@floway-dev/upstream-web';

export const cloudflareWebMeta = {
  kind: 'cloudflare',
  catalogMode: 'local-manual',
  defaultName: 'Cloudflare Workers AI',
  displayName: 'Cloudflare',
  icon: { kind: 'svg', url: cloudflareIconUrl, maskSize: '85% 85%' },
  formatSummary: record => record.config.accountId,
  cloneForCopy: (source, base) => ({
    ...base,
    kind: 'cloudflare',
    config: structuredClone(source.config),
    manual_models: structuredClone(source.manual_models),
    state: null,
  }),
  prepareFormConfig: record => withApiKeyField(record.config),
  normalizeSubmitConfig: config => {
    const next = trimApiKeyConfig(config);
    next.accountId = next.accountId.trim();
    return next;
  },
} as const satisfies Omit<
  UpstreamWebRegistration<'cloudflare', CloudflareDashboardUpstreamRecord>,
  'ConfigSection' | 'ApiPathsSection'
>;
