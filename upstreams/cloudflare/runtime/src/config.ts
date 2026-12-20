import {
  createSnapshotConfigReader,
  isRecord,
  modelsField,
  nonEmptyStringField,
  type UpstreamModelConfig,
  type UpstreamRecord,
} from '@floway-dev/upstream';
import { isCloudflareAccountId } from '@floway-dev/upstream-cloudflare-shared';

export interface CloudflareUpstreamConfig {
  accountId: string;
  apiKey: string;
}

export type CloudflareUpstreamRecord = UpstreamRecord & {
  kind: 'cloudflare';
  config: CloudflareUpstreamConfig;
};

export const validateCloudflareManualModels = (value: unknown): UpstreamModelConfig[] => {
  const models = modelsField(value, 'cloudflare');
  if (models.length === 0) throw new Error('Malformed cloudflare upstream config: models must be a non-empty array');
  if (models.some(model => model.kind === 'rerank' || model.kind === 'decision')) {
    throw new Error('Malformed cloudflare upstream config: rerank and decision models require a custom upstream');
  }
  return models;
};

export const parseCloudflareUpstreamConfig = (config: unknown): CloudflareUpstreamConfig => {
  if (!isRecord(config)) throw new Error('Malformed cloudflare upstream config: config must be an object');

  const accountId = nonEmptyStringField(config.accountId, 'cloudflare upstream config: accountId').trim();
  if (!isCloudflareAccountId(accountId)) {
    throw new Error('Malformed cloudflare upstream config: accountId must be a safe path segment');
  }

  return {
    accountId,
    apiKey: nonEmptyStringField(config.apiKey, 'cloudflare upstream config: apiKey'),
  };
};

export const assertCloudflareUpstreamRecord = (record: UpstreamRecord): CloudflareUpstreamRecord => {
  if (record.kind !== 'cloudflare') throw new Error(`Expected cloudflare upstream record, got ${record.kind}`);

  return {
    ...record,
    kind: 'cloudflare',
    config: parseCloudflareUpstreamConfig(record.config),
  };
};

export const parseCloudflareConfigFromSnapshot = createSnapshotConfigReader('cloudflare', parseCloudflareUpstreamConfig);
