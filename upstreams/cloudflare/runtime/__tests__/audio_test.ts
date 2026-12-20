import { describe, expect, test } from 'vitest';

import { cloudflareUpstreamRegistration } from '../src/registration.ts';
import { readBodyBytes, record, run, snapshot } from './helpers.ts';
import { directFetcher, type Fetcher } from '@floway-dev/http';
import { createLazyText, encodeHex, isLazyText } from '@floway-dev/json-shared';
import { jsonResponse } from '@floway-dev/test-utils';
import { stubUpstreamRuntimeRepo } from '@floway-dev/upstream/testing';

const audioModel = async () => {
  const [model] = await cloudflareUpstreamRegistration.getModels(record, {
    fetcher: directFetcher,
    repo: stubUpstreamRuntimeRepo(),
    manualModels: [{
      upstreamModelId: '@cf/openai/whisper-large-v3-turbo',
      kind: 'transcription',
      endpoints: { openaiAudioTranscriptions: {} },
    }],
  });
  return model!;
};

describe('cloudflare openaiAudioTranscriptions', () => {
  test('posts raw file bytes to /run/{model} and transforms the Cloudflare response into OpenAI { text }', async () => {
    const model = await audioModel();
    const bytes = new Uint8Array([0xff, 0x00, 0x7f, 0x80]);
    let observedUrl = '';
    let observedHeaders: Headers | undefined;
    let observedBody: Uint8Array | undefined;
    const fetcher: Fetcher = async (url, init) => {
      observedUrl = url;
      observedHeaders = new Headers(init.headers);
      observedBody = await readBodyBytes(init.body);
      return jsonResponse({ result: { text: 'hello world' }, success: true, errors: [], messages: [] });
    };

    const res = await run('openaiAudioTranscriptions', {
      upstream: snapshot,
      model,
      payload: {
        entries: [
          { name: 'file', value: { name: 'clip.wav', mediaType: 'audio/wav', bytes } },
          { name: 'model', value: 'public-model' },
        ],
      },
    }, fetcher);

    expect(observedUrl).toBe(
      'https://api.cloudflare.com/client/v4/accounts/acct_123/ai/run/@cf/openai/whisper-large-v3-turbo',
    );
    expect(observedHeaders?.get('authorization')).toBe('Bearer cf-key');
    expect(observedHeaders?.get('content-type')).toBe('audio/wav');
    expect(observedBody).toEqual(bytes);
    expect(res.response.ok).toBe(true);
    if (res.response.ok) {
      expect(res.response.value.head.status).toBe(200);
      expect(res.response.value.body).toEqual({ kind: 'json', value: { text: 'hello world' } });
    }
  });

  test('resolves lazy uploaded files through the pipeline fileStore', async () => {
    const model = await audioModel();
    const raw = new Uint8Array([1, 2, 3]);
    const sha256 = encodeHex(new Uint8Array(await crypto.subtle.digest('SHA-256', raw)));
    const lazyBase64 = createLazyText([{
      kind: 'blob',
      blob: { fileKey: 'audio-key', encoding: 'base64-binary', rawByteLength: 3, textByteLength: 4, jsonEscapedByteLength: 4, sha256 },
    }]);
    if (!isLazyText(lazyBase64)) throw new Error('expected lazy base64');
    let observedBody: Uint8Array | undefined;
    const fetcher: Fetcher = async (_url, init) => {
      observedBody = await readBodyBytes(init.body);
      return jsonResponse({ result: { text: 'ok' }, success: true });
    };
    const res = await run('openaiAudioTranscriptions', {
      upstream: snapshot,
      model,
      payload: {
        entries: [{
          name: 'file',
          value: { name: 'clip.wav', mediaType: 'audio/wav', lazyBase64, byteLength: 3 },
        }],
      },
    }, fetcher, undefined, {
      fileStore: { get: async key => (key === 'audio-key' ? raw : null), getStream: async () => null },
    });

    expect(observedBody).toEqual(raw);
    expect(res.response.ok).toBe(true);
  });

  test('rejects a missing file upload', async () => {
    const model = await audioModel();
    await expect(run('openaiAudioTranscriptions', {
      upstream: snapshot,
      model,
      payload: { entries: [{ name: 'model', value: 'public-model' }] },
    }, async () => jsonResponse({ result: { text: 'unused' } }))).rejects.toThrow('requires a multipart `file` upload');
  });

  test('encodes special characters per segment while keeping / and @ intact, and rejects traversal segments', async () => {
    const { cloudflareRunModelPath } = await import('@floway-dev/upstream-cloudflare-shared');
    expect(cloudflareRunModelPath('@cf/openai/whisper')).toBe('/run/@cf/openai/whisper');
    expect(cloudflareRunModelPath('@cf/openai/whisper v3?x=1')).toBe('/run/@cf/openai/whisper%20v3%3Fx%3D1');
    expect(() => cloudflareRunModelPath('@cf/../secret')).toThrow('Invalid Cloudflare Workers AI model id');
    expect(() => cloudflareRunModelPath('')).toThrow('Invalid Cloudflare Workers AI model id');
  });
});
