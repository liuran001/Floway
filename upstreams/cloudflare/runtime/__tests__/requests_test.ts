import { describe, expect, test } from 'vitest';

import { cloudflarePipelines } from '../src/pipelines/index.ts';
import { cloudflareUpstreamRegistration } from '../src/registration.ts';
import { directFetcher, isReplayableBody, readReplayableBody, type Fetcher, type FetchInit } from '@floway-dev/http';
import { type HostScope, type Pipeline } from '@floway-dev/pipeline';
import { jsonResponse, runPipeline, sseResponse } from '@floway-dev/test-utils';
import {
  toUpstreamSnapshot,
  type OperationResponse,
  type UpstreamModelConfig,
  type UpstreamRecord,
  type UpstreamServices,
} from '@floway-dev/upstream';
import { stubUpstreamRuntimeRepo, stubUpstreamServices } from '@floway-dev/upstream/testing';

type Op = keyof typeof cloudflarePipelines;
type DirectRequest<T extends Op> = (typeof cloudflarePipelines)[T] extends Pipeline<infer Req, any, any> ? Req : never;

const readBodyJson = async (body: FetchInit['body']): Promise<Record<string, unknown>> => {
  const init = isReplayableBody(body) ? await readReplayableBody(body) : (body ?? null);
  return JSON.parse(await new Response(init).text()) as Record<string, unknown>;
};

const modelConfigs: UpstreamModelConfig[] = [{
  upstreamModelId: '@cf/meta/llama-3.1-8b-instruct',
  kind: 'generation',
  endpoints: { openaiChatCompletions: {}, openaiResponses: {} },
}];

const record: UpstreamRecord & { readonly version: number } = {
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

const snapshot = toUpstreamSnapshot(record);

const run = async <T extends Op>(
  op: T,
  req: DirectRequest<T>,
  fetcher: Fetcher,
  onResponse?: (res: OperationResponse<T>, host: HostScope) => void | Promise<void>,
): Promise<OperationResponse<T>> => {
  const result = await runPipeline(
    cloudflarePipelines[op] as Pipeline<DirectRequest<T>, OperationResponse<T>, UpstreamServices>,
    req,
    stubUpstreamServices({ http: { fetcher: () => fetcher } }),
    onResponse === undefined ? {} : { onResponse },
  );
  expect(result.background.every(item => item.status === 'fulfilled')).toBe(true);
  return result.response;
};

const loadModel = async () => {
  const [model] = await cloudflareUpstreamRegistration.getModels(record, {
    fetcher: directFetcher,
    repo: stubUpstreamRuntimeRepo(),
    manualModels: modelConfigs,
  });
  return model!;
};

describe('cloudflare transport requests', () => {
  test('chat completions sends bearer auth and a streaming JSON body', async () => {
    const model = await loadModel();
    const seen: Array<{ url: string; headers: Headers; body: Record<string, unknown> }> = [];
    const fetcher: Fetcher = async (url, init) => {
      seen.push({ url, headers: new Headers(init.headers), body: await readBodyJson(init.body) });
      if (url.endsWith('/chat/completions')) {
        return sseResponse('data: {"id":"c1","object":"chat.completion.chunk","created":1,"model":"m","choices":[{"index":0,"delta":{"content":"hi"},"finish_reason":"stop"}]}\n\n');
      }
      return jsonResponse({ object: 'list', data: [], model: 'm' });
    };
    const chatRes = await run(
      'openaiChatCompletions',
      { upstream: snapshot, model, payload: { messages: [{ role: 'user', content: 'hello' }] } },
      fetcher,
      async (res, host) => {
        expect(res.response.ok).toBe(true);
        if (!res.response.ok) return;
        for await (const item of host.open(res.response.value.body)) expect(item.ok).toBe(true);
      },
    );
    expect(chatRes.response.ok).toBe(true);

    const embRes = await run(
      'openaiEmbeddings',
      { upstream: snapshot, model, payload: { input: 'hello' } },
      fetcher,
    );
    expect(embRes.response.ok).toBe(true);
    if (embRes.response.ok) expect(embRes.response.value.body).toEqual({ object: 'list', data: [], model: 'm' });

    expect(seen.map(item => item.url)).toEqual([
      'https://api.cloudflare.com/client/v4/accounts/acct_123/ai/v1/chat/completions',
      'https://api.cloudflare.com/client/v4/accounts/acct_123/ai/v1/embeddings',
    ]);
    expect(seen.map(item => item.body.model)).toEqual(['@cf/meta/llama-3.1-8b-instruct', '@cf/meta/llama-3.1-8b-instruct']);
    expect(seen[0]!.body.stream).toBe(true);
    for (const item of seen) {
      expect(item.headers.get('authorization')).toBe('Bearer cf-key');
      expect(item.headers.get('content-type')).toBe('application/json');
    }
  });
});
