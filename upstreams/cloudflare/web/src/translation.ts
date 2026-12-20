import type { cloudflareWebEn } from './locales/en';
import { createTypedTranslation, type FlattenCatalog } from '@floway-dev/web-i18n';

type Texts = FlattenCatalog<{
  upstreamVendors: { cloudflare: typeof cloudflareWebEn };
}>;

export const { useTranslation } = createTypedTranslation<Texts>();
