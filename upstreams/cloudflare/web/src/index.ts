import { CloudflareConfig } from './config-section';
import { cloudflareWebMeta } from './meta';
import type { CloudflareDashboardUpstreamRecord } from '@floway-dev/upstream-cloudflare-control-plane';
import { defineUpstreamWebRegistration } from '@floway-dev/upstream-web';

export const cloudflareWebRegistration = defineUpstreamWebRegistration<CloudflareDashboardUpstreamRecord>()({
  ...cloudflareWebMeta,
  // Stated literally alongside the spread because tools/plugin-sdk scans src/index.ts statically for displayName.
  displayName: 'Cloudflare',
  ConfigSection: CloudflareConfig,
});
