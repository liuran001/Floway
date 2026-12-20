import {
  carryResources,
  createStream,
  defineStep,
  getHeader,
  ok,
  required,
  setHeader,
  type Result,
} from '@floway-dev/pipeline';
import { isEventStreamMediaType, serializeSseFrame } from '@floway-dev/protocols/common';
import {
  openaiResponsesProtocolFrameToSSEFrame,
  openaiResponsesResultToEvents,
  type OpenAIResponsesResultEx,
} from '@floway-dev/protocols/openai-responses';
import {
  concatBytes,
  type HttpTransportFailure,
  type OutboundHttpRawResponse,
} from '@floway-dev/upstream';

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

const replayBytes = (
  scope: Parameters<typeof createStream>[0],
  bytes: Uint8Array,
) => createStream<Result<Uint8Array, HttpTransportFailure>>(scope, producer => (async function* () {
  if (producer.signal.aborted) return;
  yield ok(bytes);
})());

// Workers AI's `/v1/responses` endpoint only supports non-streaming gpt-oss
// responses. Floway's Responses contract is stream-shaped, so a 2xx JSON body
// is expanded into the canonical SSE event sequence the core decoder expects.
export const cloudflareResponsesJsonToSseStage = defineStep({
  name: 'cloudflare:openai-responses:json-to-sse',
  response: {
    needs: {
      'outbound.http.raw': required<Result<OutboundHttpRawResponse, HttpTransportFailure>>(),
    },
    provides: {
      'outbound.http.raw': required<Result<OutboundHttpRawResponse, HttpTransportFailure>>(),
    },
  },
  execute: async (req, scope) => {
    const res = await scope.next(req);
    const rawResult = res['outbound.http.raw'];
    if (!rawResult.ok) return res;

    const raw = rawResult.value;
    if (raw.head.status < 200 || raw.head.status >= 300) return res;
    if (raw.body === null) return res;
    const contentType = getHeader(raw.head.headers, 'content-type');
    if (contentType !== undefined && isEventStreamMediaType(contentType)) return res;

    const chunks: Uint8Array[] = [];
    const reader = scope.open(raw.body);
    try {
      for await (const chunk of reader) {
        if (!chunk.ok) {
          const failed = createStream<Result<Uint8Array, HttpTransportFailure>>(
            scope,
            producer => (async function* () {
              if (producer.signal.aborted) return;
              yield chunk;
            })(),
          );
          return {
            ...res,
            'outbound.http.raw': carryResources(ok({ head: raw.head, body: failed }), failed),
          };
        }
        chunks.push(chunk.value);
      }
    } finally {
      reader.discard();
    }

    const originalBytes = concatBytes(...chunks);
    let parsed: unknown;
    try {
      parsed = JSON.parse(textDecoder.decode(originalBytes)) as unknown;
    } catch {
      const replayed = replayBytes(scope, originalBytes);
      return {
        ...res,
        'outbound.http.raw': carryResources(ok({ head: raw.head, body: replayed }), replayed),
      };
    }

    if (typeof parsed !== 'object' || parsed === null) {
      const replayed = replayBytes(scope, originalBytes);
      return {
        ...res,
        'outbound.http.raw': carryResources(ok({ head: raw.head, body: replayed }), replayed),
      };
    }

    let sseText: string;
    try {
      // Workers AI returns the standard Responses JSON object; the protocol
      // expander validates its terminal status and output shape.
      const result = parsed as OpenAIResponsesResultEx;
      sseText = openaiResponsesResultToEvents(result)
        .map(frame => serializeSseFrame(openaiResponsesProtocolFrameToSSEFrame(frame)))
        .join('');
    } catch {
      const replayed = replayBytes(scope, originalBytes);
      return {
        ...res,
        'outbound.http.raw': carryResources(ok({ head: raw.head, body: replayed }), replayed),
      };
    }

    const bytes = textEncoder.encode(sseText);
    const body = replayBytes(scope, bytes);
    const head = {
      status: raw.head.status,
      headers: setHeader(raw.head.headers, 'content-type', 'text/event-stream'),
    };
    return {
      ...res,
      'outbound.http.raw': carryResources(ok({ head, body }), body),
    };
  },
});
