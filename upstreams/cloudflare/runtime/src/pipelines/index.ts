import { parseCloudflareConfigFromSnapshot, type CloudflareUpstreamConfig } from '../config.ts';
import { findCloudflareAudioFile } from './lib/audio.ts';
import { decodeCloudflareChatCompletionsStream, normalizeCloudflareChatMessages } from './lib/chat-completions.ts';
import { cloudflareHeaders } from './lib/headers.ts';
import { cloudflareResolveAudioFileStage } from './stages/resolve-audio-file.ts';
import { cloudflareResponsesJsonToSseStage } from './stages/responses-json-to-sse.ts';
import { cloudflareTransformAudioResponseStage } from './stages/transform-audio-response.ts';
import { compose } from '@floway-dev/pipeline';
import { isLazyUploadedFile } from '@floway-dev/protocols/common';
import {
  createBuildHttpRequestStage,
  createDecodeOpenAIResponsesStage,
  createDecodeProtocolResponseStage,
  OPERATION_RESPONSE,
  PROTOCOL_OPS,
  protocolOpSpaces,
  readHttpResponseStage,
  sendHttpStage,
  UPSTREAM_OPENAI_RESPONSES_REQUEST,
  UPSTREAM_REQUEST,
  upstreamSpace,
  type BuildHttpRequestInput,
  type OutboundHttpRequest,
  type ProtocolOp,
  type UpstreamPipelineMap,
} from '@floway-dev/upstream';
import { cloudflareAiUrl, cloudflareRunModelPath } from '@floway-dev/upstream-cloudflare-shared';

const buildCloudflareHttpRequest = <Op extends ProtocolOp>(
  op: Op,
  build: (input: BuildHttpRequestInput<Op>, config: CloudflareUpstreamConfig) => OutboundHttpRequest,
) =>
  createBuildHttpRequestStage(op, {
    name: `cloudflare:${PROTOCOL_OPS[op].slug}:build-http-request`,
    build: input => build(input, parseCloudflareConfigFromSnapshot(input.upstream)),
  });

const JSON_CONTENT_TYPE = 'application/json';

export const cloudflarePipelines = {
  openaiChatCompletions: compose({
    name: `cloudflare:${PROTOCOL_OPS.openaiChatCompletions.slug}`,
    spaces: [upstreamSpace, protocolOpSpaces.openaiChatCompletions],
    request: UPSTREAM_REQUEST,
    response: OPERATION_RESPONSE,
    stages: [
      buildCloudflareHttpRequest('openaiChatCompletions', ({ model, payload }, config) => ({
        url: cloudflareAiUrl(config.accountId, '/v1/chat/completions'),
        method: 'POST',
        headers: cloudflareHeaders(config, JSON_CONTENT_TYPE),
        body: {
          kind: 'json',
          value: {
            ...payload,
            messages: normalizeCloudflareChatMessages(payload.messages),
            stream: true,
            model: model.upstreamModelId,
          },
        },
      })),
      createDecodeProtocolResponseStage('openaiChatCompletions', {
        name: `cloudflare:${PROTOCOL_OPS.openaiChatCompletions.slug}:decode-protocol-response`,
        stream: decodeCloudflareChatCompletionsStream,
      }),
      readHttpResponseStage,
      sendHttpStage,
    ],
  }),

  openaiEmbeddings: compose({
    name: `cloudflare:${PROTOCOL_OPS.openaiEmbeddings.slug}`,
    spaces: [upstreamSpace, protocolOpSpaces.openaiEmbeddings],
    request: UPSTREAM_REQUEST,
    response: OPERATION_RESPONSE,
    stages: [
      buildCloudflareHttpRequest('openaiEmbeddings', ({ model, payload }, config) => ({
        url: cloudflareAiUrl(config.accountId, '/v1/embeddings'),
        method: 'POST',
        headers: cloudflareHeaders(config, JSON_CONTENT_TYPE),
        body: { kind: 'json', value: { ...payload, model: model.upstreamModelId } },
      })),
      createDecodeProtocolResponseStage('openaiEmbeddings'),
      readHttpResponseStage,
      sendHttpStage,
    ],
  }),

  openaiResponses: compose({
    name: `cloudflare:${PROTOCOL_OPS.openaiResponses.slug}`,
    spaces: [upstreamSpace, protocolOpSpaces.openaiResponses],
    request: UPSTREAM_OPENAI_RESPONSES_REQUEST,
    response: OPERATION_RESPONSE,
    stages: [
      buildCloudflareHttpRequest('openaiResponses', ({ model, payload, action }, config) => {
        if (action === 'compact') {
          throw new Error('Cloudflare Workers AI does not support OpenAI Responses compaction');
        }
        return {
          url: cloudflareAiUrl(config.accountId, '/v1/responses'),
          method: 'POST',
          headers: cloudflareHeaders(config, JSON_CONTENT_TYPE),
          body: { kind: 'json', value: { ...payload, stream: false, model: model.upstreamModelId } },
        };
      }),
      createDecodeOpenAIResponsesStage(),
      readHttpResponseStage,
      cloudflareResponsesJsonToSseStage,
      sendHttpStage,
    ],
  }),

  openaiAudioTranscriptions: compose({
    name: `cloudflare:${PROTOCOL_OPS.openaiAudioTranscriptions.slug}`,
    spaces: [upstreamSpace, protocolOpSpaces.openaiAudioTranscriptions],
    request: UPSTREAM_REQUEST,
    response: OPERATION_RESPONSE,
    stages: [
      cloudflareResolveAudioFileStage,
      buildCloudflareHttpRequest('openaiAudioTranscriptions', ({ model, payload }, config) => {
        const file = findCloudflareAudioFile(payload);
        if (file === undefined) {
          throw new Error('Cloudflare audio transcription requires a multipart `file` upload');
        }
        if (isLazyUploadedFile(file)) {
          throw new Error('Cloudflare audio transcription file must be resolved before building the request');
        }
        const mediaType = file.mediaType.trim() === '' ? 'application/octet-stream' : file.mediaType;
        return {
          url: cloudflareAiUrl(config.accountId, cloudflareRunModelPath(model.upstreamModelId)),
          method: 'POST',
          headers: cloudflareHeaders(config, mediaType),
          body: { kind: 'bytes', bytes: file.bytes, mediaType },
        };
      }),
      cloudflareTransformAudioResponseStage,
      createDecodeProtocolResponseStage('openaiAudioTranscriptions'),
      readHttpResponseStage,
      sendHttpStage,
    ],
  }),
} satisfies UpstreamPipelineMap;
