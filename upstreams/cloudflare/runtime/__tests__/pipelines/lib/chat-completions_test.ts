import { describe, expect, test } from 'vitest';

import { loadModel, readBodyJson, run, snapshot } from '../../helpers.ts';
import type { Fetcher } from '@floway-dev/http';
import type { OpenAIChatCompletionsStreamEventEx } from '@floway-dev/protocols/openai-chat-completions';
import { sseResponse } from '@floway-dev/test-utils';

const sse = (chunks: readonly unknown[]): string =>
  `${chunks.map(chunk => `data: ${JSON.stringify(chunk)}\n\n`).join('')}data: [DONE]\n\n`;

const chunk = (delta: Record<string, unknown>, usage: [number, number], finishReason: string | null = null) => ({
  id: 'id-1',
  object: 'chat.completion.chunk',
  created: 1,
  model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
  choices: [{ index: 0, delta, finish_reason: finishReason }],
  usage: { prompt_tokens: usage[0], completion_tokens: usage[1], total_tokens: usage[0] + usage[1] },
});

// Shape captured from Workers AI `@cf/meta/llama-3.3-70b-instruct-fp8-fast`
// answering "Count from 1 to 5.": per-chunk usage increments, a numeric `1`
// token, and a closing chunk that carries the request totals.
const WORKERS_AI_COUNT_STREAM = sse([
  chunk({ role: 'assistant', content: '' }, [43, 0]),
  chunk({ content: 1 }, [0, 1]),
  chunk({ content: ', 2' }, [0, 3]),
  chunk({ content: ', 3' }, [0, 3]),
  chunk({}, [0, 0], 'stop'),
  chunk({}, [43, 15], 'stop'),
]);

const collect = async (fetcher: Fetcher, payload: Record<string, unknown>) => {
  const model = await loadModel();
  const events: OpenAIChatCompletionsStreamEventEx[] = [];
  const res = await run(
    'openaiChatCompletions',
    { upstream: snapshot, model, payload: payload as never },
    fetcher,
    async (response, host) => {
      expect(response.response.ok).toBe(true);
      if (!response.response.ok) return;
      for await (const item of host.open(response.response.value.body)) {
        expect(item.ok).toBe(true);
        if (item.ok) events.push(item.value);
      }
    },
  );
  expect(res.response.ok).toBe(true);
  return events;
};

describe('cloudflare chat completions', () => {
  test('sends assistant tool-call turns with string content that Workers AI accepts', async () => {
    let body: Record<string, unknown> | undefined;
    const fetcher: Fetcher = async (_url, init) => {
      body = await readBodyJson(init.body);
      return sseResponse(WORKERS_AI_COUNT_STREAM);
    };
    const toolCalls = [{ id: 'call_1', type: 'function', function: { name: 'get_weather', arguments: '{"city":"Paris"}' } }];
    await collect(fetcher, {
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'What is the weather in Paris?' }] },
        { role: 'assistant', content: null, tool_calls: toolCalls },
        { role: 'tool', tool_call_id: 'call_1', content: 'Sunny, 21C' },
        { role: 'assistant', tool_calls: toolCalls },
        { role: 'assistant', content: 'Checking.', tool_calls: toolCalls },
      ],
    });

    expect(body?.messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'What is the weather in Paris?' }] },
      { role: 'assistant', content: '', tool_calls: toolCalls },
      { role: 'tool', tool_call_id: 'call_1', content: 'Sunny, 21C' },
      { role: 'assistant', content: '', tool_calls: toolCalls },
      { role: 'assistant', content: 'Checking.', tool_calls: toolCalls },
    ]);
  });

  test('restores numeric tokens as text and reports only the closing usage totals', async () => {
    const events = await collect(async () => sseResponse(WORKERS_AI_COUNT_STREAM), {
      messages: [{ role: 'user', content: 'Count from 1 to 5.' }],
    });

    const chunks = events.filter(event => 'choices' in event);
    expect(chunks.flatMap(event => event.choices.map(choice => choice.delta.content ?? null)))
      .toEqual(['', '1', ', 2', ', 3', null, null]);
    expect(chunks.slice(0, -1).every(event => event.usage === undefined)).toBe(true);
    expect(chunks.at(-1)).toEqual({
      id: 'id-1',
      object: 'chat.completion.chunk',
      created: 1,
      model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
      choices: [],
      usage: { prompt_tokens: 43, completion_tokens: 15, total_tokens: 58 },
    });
  });
});
