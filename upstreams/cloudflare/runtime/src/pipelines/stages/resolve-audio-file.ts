import { findCloudflareAudioFile } from '../lib/audio.ts';
import { decodeForgivingBase64, unspillLazyText } from '@floway-dev/json-shared';
import { defineStep, required, service } from '@floway-dev/pipeline';
import { isLazyUploadedFile, type UploadedFile } from '@floway-dev/protocols/common';
import type { OpenAIAudioTranscriptionRequest } from '@floway-dev/protocols/openai-audio';
import type { UpstreamServices } from '@floway-dev/upstream';

// Cloudflare's `/run/{model}` audio endpoint takes the file as the raw request
// body, so lazy multipart uploads are materialized before the synchronous HTTP
// request builder runs.
export const cloudflareResolveAudioFileStage = defineStep({
  name: 'cloudflare:openai-audio-transcriptions:resolve-file',
  services: service<UpstreamServices>(),
  request: {
    needs: { payload: required<OpenAIAudioTranscriptionRequest>() },
    provides: { payload: required<OpenAIAudioTranscriptionRequest>() },
  },
  execute: async (req, scope) => {
    const file = findCloudflareAudioFile(req.payload);
    if (file === undefined) {
      throw new Error('Cloudflare audio transcription requires a multipart `file` upload');
    }
    if (!isLazyUploadedFile(file)) {
      return await scope.next(req);
    }

    const fileStore = scope.services.fileStore;
    if (fileStore === undefined) {
      throw new Error('Cannot resolve a lazy Cloudflare audio upload without a fileStore');
    }
    const base64 = await unspillLazyText(file.lazyBase64, fileStore);
    const bytes = decodeForgivingBase64(base64);
    if (bytes.byteLength !== file.byteLength) {
      throw new Error(
        `Lazy Cloudflare audio upload length mismatch: expected ${file.byteLength}, got ${bytes.byteLength}`,
      );
    }

    const resolved: UploadedFile = {
      name: file.name,
      mediaType: file.mediaType,
      bytes,
    };
    const entries = req.payload.entries.map(entry =>
      entry.name === 'file' && entry.value === file ? { ...entry, value: resolved } : entry);
    return await scope.next({ ...req, payload: { entries } });
  },
});
