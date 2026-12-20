import { expect } from 'vitest';

import { cloudflarePipelines } from '../src/pipelines/index.ts';
import { cloudflareUpstreamRegistration } from '../src/registration.ts';
import { directFetcher, isReplayableBody, readReplayableBody, type Fetcher, type FetchInit } from '@floway-dev/http';
import { type HostScope, type Pipeline } from '@floway-dev/pipeline';
import { runPipeline } from '@floway-dev/test-utils';
import {
  toUpstreamSnapshot,
  type OperationResponse,
  type UpstreamModel,
  type UpstreamModelConfig,
  type UpstreamRecord,
  type UpstreamServices,
} from '@floway-dev/upstream';
import { stubUpstreamRuntimeRepo, stubUpstreamServices } from '@floway-dev/upstream/testing';

export type CloudflareOp = keyof typeof cloudflarePipelines;
export type DirectRequest<T extends CloudflareOp> =
  (typeof cloudflarePipelines)[T] extends Pipeline<infer Req, any, any> ? Req : never;

export const modelConfigs: UpstreamModelConfig[] = [{
  upstreamModelId: '@cf/meta/llama-3.1-8b-instruct',
  kind: 'generation',
  endpoints: { openaiChatCompletions: {}, openaiEmbeddings: {}, openaiResponses: {} },
}];

export const record: UpstreamRecord & { readonly version: number } = {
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
  config: { accountId: 'acct_123', apiKey: 'cf-key' },
};

export const snapshot = toUpstreamSnapshot(record);

export const readBodyInit = async (body: FetchInit['body']): Promise<BodyInit | null> =>
  isReplayableBody(body) ? await readReplayableBody(body) : (body ?? null);

export const readBodyJson = async (body: FetchInit['body']): Promise<Record<string, unknown>> =>
  JSON.parse(await new Response(await readBodyInit(body)).text()) as Record<string, unknown>;

export const readBodyBytes = async (body: FetchInit['body']): Promise<Uint8Array> => {
  if (body === undefined || body === null) return new Uint8Array();
  if (isReplayableBody(body)) return await readReplayableBody(body);
  if (body instanceof Uint8Array) return body;
  return new Uint8Array(await new Response(body).arrayBuffer());
};

export const run = async <T extends CloudflareOp>(
  op: T,
  req: DirectRequest<T>,
  fetcher: Fetcher,
  onResponse?: (res: OperationResponse<T>, host: HostScope) => void | Promise<void>,
  services: Partial<Pick<UpstreamServices, 'fileStore'>> = {},
): Promise<OperationResponse<T>> => {
  const result = await runPipeline(
    cloudflarePipelines[op] as Pipeline<DirectRequest<T>, OperationResponse<T>, UpstreamServices>,
    req,
    stubUpstreamServices({ http: { fetcher: () => fetcher }, ...services }),
    onResponse === undefined ? {} : { onResponse },
  );
  expect(result.background.every(item => item.status === 'fulfilled')).toBe(true);
  return result.response;
};

export const loadModel = async (): Promise<UpstreamModel> => {
  const [model] = await cloudflareUpstreamRegistration.getModels(record, {
    fetcher: directFetcher,
    repo: stubUpstreamRuntimeRepo(),
    manualModels: modelConfigs,
  });
  return model!;
};
