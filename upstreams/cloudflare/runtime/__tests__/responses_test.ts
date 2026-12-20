import { expect, test } from 'vitest';

import { loadModel, readBodyJson, run, snapshot } from './helpers.ts';
import type { Fetcher } from '@floway-dev/http';
import { jsonResponse } from '@floway-dev/test-utils';

test('openaiResponses forces stream false and expands non-stream JSON into canonical SSE events', async () => {
  const model = await loadModel();
  let observedUrl = '';
  let observedBody: Record<string, unknown> | undefined;
  const events: string[] = [];
  const fetcher: Fetcher = async (url, init) => {
    observedUrl = url;
    observedBody = await readBodyJson(init.body);
    return jsonResponse({
      id: 'resp_1',
      object: 'response',
      created_at: 1,
      status: 'completed',
      model: '@cf/meta/llama-3.1-8b-instruct',
      output: [{
        type: 'message',
        id: 'msg_1',
        status: 'completed',
        role: 'assistant',
        content: [{ type: 'output_text', text: 'hello back', annotations: [] }],
      }],
      error: null,
      incomplete_details: null,
    });
  };

  const res = await run(
    'openaiResponses',
    { upstream: snapshot, model, action: 'generate', payload: { input: [{ type: 'message', role: 'user', content: 'hello' }], stream: true } },
    fetcher,
    async (response, host) => {
      expect(response.response.ok).toBe(true);
      if (!response.response.ok) return;
      for await (const item of host.open(response.response.value.body)) {
        expect(item.ok).toBe(true);
        if (item.ok) events.push(item.value.type);
      }
    },
  );

  expect(res.response.ok).toBe(true);
  expect(observedUrl).toBe('https://api.cloudflare.com/client/v4/accounts/acct_123/ai/v1/responses');
  expect(observedBody?.model).toBe('@cf/meta/llama-3.1-8b-instruct');
  expect(observedBody?.stream).toBe(false);
  expect(events).toContain('response.output_text.delta');
  expect(events.at(-1)).toBe('response.completed');
});
