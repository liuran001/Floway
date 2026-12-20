import type { CloudflareUpstreamConfig } from '../../config.ts';
import { secret, type HttpHeaders } from '@floway-dev/pipeline';

export const cloudflareHeaders = (
  config: CloudflareUpstreamConfig,
  contentType?: string,
): HttpHeaders => contentType !== undefined && contentType.trim() !== ''
  ? [
      ['authorization', secret(`Bearer ${config.apiKey}`)],
      ['content-type', contentType],
    ]
  : [['authorization', secret(`Bearer ${config.apiKey}`)]];
