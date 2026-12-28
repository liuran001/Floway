import { readSafeJsonInteger, type TextValue } from '@floway-dev/json-shared';
import {
  decodeOpenAIChatCompletionsStream,
  isOpenAIChatCompletionsErrorEvent,
  type OpenAIChatCompletionsMessageEx,
  type OpenAIChatCompletionsStreamEvent,
  type OpenAIChatCompletionsUsageEx,
} from '@floway-dev/protocols/openai-chat-completions';
import type { DecodeProtocolStreamFn } from '@floway-dev/upstream';

// Workers AI chat models served through the legacy Workers AI input schema
// (for example `@cf/meta/llama-3.3-70b-instruct-fp8-fast` and
// `@cf/openai/gpt-oss-120b`) validate every message as `{ role, content:
// string | parts[] }` and reject an assistant tool-call turn whose `content`
// is `null` or absent with HTTP 400 code 5006 ("oneOf at '/' not met"), even
// though OpenAI Chat Completions allows both. An empty string carries the same
// meaning and is accepted by every Workers AI chat model.
// https://developers.cloudflare.com/workers-ai/configuration/open-ai-compatibility/
// https://developers.cloudflare.com/workers-ai/models/llama-3.3-70b-instruct-fp8-fast/
// https://platform.openai.com/docs/api-reference/chat/create#chat_create-messages
export const normalizeCloudflareChatMessages = <TText extends TextValue>(
  messages: readonly OpenAIChatCompletionsMessageEx<TText>[],
): OpenAIChatCompletionsMessageEx<TText>[] =>
  messages.map(message =>
    message.role === 'assistant' && (message.content === null || message.content === undefined)
      ? { ...message, content: '' as TText }
      : message);

// Workers AI streams numeric-looking tokens as JSON numbers, for example
// `"delta":{"content":1}` from `@cf/meta/llama-3.3-70b-instruct-fp8-fast`
// answering "Count from 1 to 5.". The token text is the number's JSON
// spelling, so it is restored as a string before protocol consumers drop the
// non-string delta.
// https://developers.cloudflare.com/workers-ai/configuration/open-ai-compatibility/
const CLOUDFLARE_DELTA_TEXT_FIELDS = ['content', 'reasoning_content', 'reasoning'] as const;

const restoreScalarDeltaText = (event: OpenAIChatCompletionsStreamEvent): OpenAIChatCompletionsStreamEvent => {
  if (!Array.isArray(event.choices)) return event;
  let changed = false;
  const choices = event.choices.map(choice => {
    const delta = choice.delta as Record<string, unknown> | undefined;
    if (delta === undefined || delta === null) return choice;
    let restored: Record<string, unknown> | undefined;
    for (const field of CLOUDFLARE_DELTA_TEXT_FIELDS) {
      const value = delta[field];
      if (typeof value === 'number' || typeof value === 'boolean') {
        restored ??= { ...delta };
        restored[field] = JSON.stringify(value);
      }
    }
    if (restored === undefined) return choice;
    changed = true;
    return { ...choice, delta: restored as typeof choice.delta };
  });
  return changed ? { ...event, choices } : event;
};

// Workers AI attaches `usage` to every streamed chunk regardless of
// `stream_options`, reporting that chunk's increment rather than a running
// total, and closes with a chunk carrying the request totals. Consumers read a
// chunk's usage as cumulative (OpenAI `include_usage`, vLLM
// `continuous_usage_stats`), so per-chunk increments are withheld and the last
// reported usage — the totals — is emitted once as the standard usage-only
// chunk after the upstream stream completes.
// https://developers.cloudflare.com/workers-ai/configuration/open-ai-compatibility/
// https://platform.openai.com/docs/api-reference/chat/create#chat_create-stream_options
export const decodeCloudflareChatCompletionsStream: DecodeProtocolStreamFn<'openaiChatCompletions'> = ({ req }) => {
  const expectedChoices = readSafeJsonInteger(req.payload.n) ?? 1;
  return async function* (frames, signal) {
    let totals: { readonly usage: OpenAIChatCompletionsUsageEx; readonly chunk: OpenAIChatCompletionsStreamEvent } | null = null;
    for await (const item of decodeOpenAIChatCompletionsStream(frames, { signal, expectedChoices })) {
      if (!item.ok) {
        yield item;
        return;
      }
      const event = item.value;
      if (isOpenAIChatCompletionsErrorEvent(event)) {
        yield item;
        return;
      }
      const { usage, ...rest } = restoreScalarDeltaText(event);
      if (usage === undefined || usage === null) {
        yield { ok: true, value: rest };
        continue;
      }
      totals = { usage, chunk: rest };
      if (rest.choices.length > 0) yield { ok: true, value: rest };
    }
    if (totals !== null && !signal.aborted) {
      const { chunk, usage } = totals;
      yield {
        ok: true,
        value: { id: chunk.id, object: chunk.object, created: chunk.created, model: chunk.model, choices: [], usage },
      };
    }
  };
};
