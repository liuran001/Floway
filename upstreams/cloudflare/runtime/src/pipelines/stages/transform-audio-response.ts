import { defineStep, isStream, required, setHeader } from '@floway-dev/pipeline';
import type { BufferedHttpBody } from '@floway-dev/protocols/common';
import { operationOk, type ProtocolOperationResult } from '@floway-dev/upstream';

const cloudflareTranscriptionText = (body: BufferedHttpBody): string | null => {
  let parsed: unknown;
  if (body.kind === 'json') {
    parsed = body.value;
  } else if (body.kind === 'text') {
    try {
      parsed = JSON.parse(body.text) as unknown;
    } catch {
      return null;
    }
  } else {
    return null;
  }

  if (typeof parsed !== 'object' || parsed === null || !('result' in parsed)) return null;
  const result = parsed.result;
  if (typeof result !== 'object' || result === null || !('text' in result)) return null;
  const text = result.text;
  return typeof text === 'string' ? text : null;
};

// Workers AI answers `/run/{model}` with `{ result: { text }, success, ... }`.
// Floway's OpenAI transcription contract carries `{ text }` in a JSON body.
export const cloudflareTransformAudioResponseStage = defineStep({
  name: 'cloudflare:openai-audio-transcriptions:transform-response',
  response: {
    needs: {
      response: required<ProtocolOperationResult<'openaiAudioTranscriptions'>>(),
    },
    provides: {
      response: required<ProtocolOperationResult<'openaiAudioTranscriptions'>>(),
    },
  },
  execute: async (req, scope) => {
    const res = await scope.next(req);
    if (!res.response.ok) return res;

    const { head, body } = res.response.value;
    if (isStream(body)) return res;
    const text = cloudflareTranscriptionText(body);
    if (text === null) return res;

    return {
      ...res,
      response: operationOk(
        {
          status: head.status,
          headers: setHeader(head.headers, 'content-type', 'application/json'),
        },
        { kind: 'json', value: { text } },
      ),
    };
  },
});
