import type { UploadedFile } from '@floway-dev/protocols/common';
import type { OpenAIAudioTranscriptionRequest } from '@floway-dev/protocols/openai-audio';

export const findCloudflareAudioFile = (
  payload: OpenAIAudioTranscriptionRequest,
): UploadedFile | undefined => {
  const entry = payload.entries.find(candidate =>
    candidate.name === 'file' && typeof candidate.value !== 'string');
  if (entry === undefined || typeof entry.value === 'string') return undefined;
  return entry.value;
};
