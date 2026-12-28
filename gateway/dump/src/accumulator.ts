// Per-request telemetry and dump archive collector instantiated by HTTP and
// WebSocket hosts. Lightweight request metadata (`request_logs`) can be
// collected with zero payload buffering (`capturePayloads: false`), while
// full HTTP/SSE body archival (`dump_records` + FileStore) runs only when the
// API key has dump retention configured (`capturePayloads: true`). Both share
// the exact same ULID record id.

import type { DumpBroker } from './broker.ts';
import { createHttpCapture } from './http-capture.ts';
import { getDumpBroker, getDumpStore } from './registry.ts';
import type { DumpBodyWriter, DumpSpillSession, DumpStore } from './store-contract.ts';
import { ulid } from './ulid.ts';
import { contentTypeOf } from './wire.ts';
import {
  computeUsageDetailCost,
  decimalUsdToNanodollars,
  outputTokenQuantity,
  sumInputTokenQuantities,
  type DumpBlobBody,
  type DumpBody,
  type DumpErrorMeta,
  type DumpMetadata,
  type DumpRecordId,
  type DumpRequestBody,
  type DumpStreamEvent,
  type DumpTargetApi,
  type DumpUpstreamRef,
  type DumpWriteExchange,
  type DumpWriteRecord,
  type MeteredModelIdentity,
  type RequestLogAdminMeta,
  type RequestLogFailoverAttempt,
  type RequestLogOperation,
  type RequestLogOutcome,
  type RequestLogRecord,
  type RequestLogUsageDetail,
  type RequestLogUsageMetric,
  type StoredDumpResponseBody,
  type StoredDumpUpstreamResponse,
  type UsageMetricRecord,
  type UsageQuantities,
} from '@floway-dev/gateway-contracts';
import { getRepo } from '@floway-dev/gateway-repo';
import type { ProtocolFrame } from '@floway-dev/protocols/common';
import type { HttpCapture } from '@floway-dev/upstream';

const EMPTY_BYTES = new Uint8Array(0);

export interface DumpUpstreamLookup {
  readonly upstreams: {
    getById(id: string): Promise<DumpUpstreamRef | null>;
  };
  readonly requestLogs?: {
    insert(record: RequestLogRecord): Promise<void>;
  };
}

// Captured once at the host boundary so persistence never re-reads the
// consumed inbound request stream.
interface DumpRequestSnapshot {
  readonly method: string;
  readonly path: string;
  readonly headers: ReadonlyArray<readonly [string, string]>;
  readonly bodyByteLength?: number;
  readonly streamError?: string | null;
}

// Handle returned by `DumpAccumulator.beginRequestBody` so HTTP hosts stream
// inbound chunks into dump storage without touching spill sessions or error
// isolation directly.
export interface DumpInboundRequestHandle {
  write(chunk: Uint8Array): Promise<void>;
  finish(byteLength: number): Promise<void>;
  fail(error: unknown, streamError: string): Promise<void>;
}

interface DumpResponseCaptureInput {
  readonly status: number;
  readonly headers: ReadonlyArray<readonly [string, string]>;
  readonly rawCaptured: boolean;
  readonly streamed?: boolean;
  readonly bytes: Uint8Array;
  readonly encoding?: DumpBody['encoding'];
  readonly payloadBytes: number;
  readonly streamError: string | null;
}

export interface DumpRequestLogConfig {
  readonly enabled: boolean;
  readonly userId: number;
  readonly operation: RequestLogOperation;
  readonly runtimeLocation: string;
  readonly clientIp: string | null;
}

interface DumpAccumulatorBindings {
  readonly repo?: DumpUpstreamLookup;
  readonly dumpStore?: DumpStore;
  readonly dumpBroker?: DumpBroker;
  readonly capturePayloads?: boolean;
  readonly requestLog?: DumpRequestLogConfig | null;
}

const oneLineError = (err: unknown): string => {
  const msg = (err instanceof Error ? err.message : String(err)).replace(/\s+/g, ' ').trim();
  return msg.length > 500 ? `${msg.slice(0, 497)}…` : msg;
};

const resolveUpstreamRef = async (repo: DumpUpstreamLookup, id: string | null): Promise<DumpUpstreamRef | null> => {
  if (!id) return null;
  const upstream = await repo.upstreams.getById(id);
  if (!upstream) return null;
  return { id: upstream.id, name: upstream.name, kind: upstream.kind, hue: upstream.hue };
};

const numericMetric = (quantities: UsageQuantities, key: keyof UsageQuantities): number => {
  const raw = quantities[key];
  return raw === undefined ? 0 : Math.round(Number(raw));
};

const deriveOutcome = (
  status: number | null,
  errorMeta: DumpErrorMeta | null,
  upstreamId: string | null,
  aborted: boolean,
): RequestLogOutcome => {
  if (aborted) return 'aborted';
  if (errorMeta?.kind === 'upstream') return 'upstream_error';
  if (errorMeta?.kind === 'gateway') return 'gateway_error';
  if (errorMeta?.kind === 'failed') return 'failed';
  if (status !== null && status >= 400) {
    return upstreamId !== null ? 'upstream_error' : 'gateway_error';
  }
  return 'ok';
};

const deriveErrorSummary = (
  status: number | null,
  errorMeta: DumpErrorMeta | null,
  outcome: RequestLogOutcome,
  failoverAttempts: readonly RequestLogFailoverAttempt[],
): string | null => {
  if (outcome === 'ok') return null;
  if (outcome === 'aborted') return 'Client disconnected';
  if (errorMeta?.kind === 'failed') return errorMeta.reason;
  const lastAttemptError = failoverAttempts.at(-1)?.error;
  if (lastAttemptError) return lastAttemptError;
  if (outcome === 'upstream_error') return status !== null ? `Upstream returned HTTP ${status}` : 'Upstream error';
  if (outcome === 'gateway_error') return status !== null ? `Gateway returned HTTP ${status}` : 'Gateway error';
  return status !== null ? `HTTP ${status}` : 'Request failed';
};

const isBlobEmpty = (body: DumpBlobBody): boolean =>
  body.kind === 'bytes' ? body.bytes.byteLength === 0 : body.byteLength === 0;

const settleHandled = <T>(promise: Promise<T>): Promise<T> => {
  void promise.catch(() => {});
  return promise;
};

// Per-request telemetry & optional payload dump collector.
// When `capturePayloads` is false, zero request/response bytes or SSE frames
// are buffered — only lightweight scalar fields are retained for `request_logs`.
const EMPTY_EXCHANGES: readonly DumpWriteExchange[] = Object.freeze([]);

export class DumpAccumulator {
  // Shared by the request log row and the dump record.
  readonly recordId: DumpRecordId;
  readonly capturePayloads: boolean;
  readonly requestLogEnabled: boolean;
  private readonly mutableExchanges: DumpWriteExchange[] | null;
  private readonly session: DumpSpillSession | null;
  private readonly httpCaptureSession: ReturnType<typeof createHttpCapture> | null;
  readonly httpCapture: HttpCapture | undefined;
  private events: DumpStreamEvent[] | null = null;
  private _sentPayloadBytes = 0;
  private requestByteLength: number;
  private requestStreamError: string | null;
  private requestedModelName: string | null = null;
  private model: string | null = null;
  private upstreamId: string | null = null;
  private inputTokens: number | null = null;
  private outputTokens: number | null = null;
  private cacheReadTokens = 0;
  private cacheWriteTokens = 0;
  private cacheWrite1hTokens = 0;
  private usageMetrics: RequestLogUsageMetric[] | null = null;
  private pricingSelector: RequestLogUsageDetail['pricingSelector'];
  private serviceTier: string | null | undefined;
  private costNanodollars: number | null = null;
  private costUsd: RequestLogRecord['costUsd'] = null;
  private ttftMs: number | null = null;
  private tpotUs: number | null = null;
  private upstreamRequestId: string | null = null;
  private failoverAttempts: RequestLogFailoverAttempt[] | null = null;
  private errorMeta: DumpErrorMeta | null = null;
  private attemptUpstreamErrorId: string | null = null;
  private capturedRequestBody: Promise<DumpRequestBody>;
  // Pre-translation (target-protocol) view. Populated only on translated turns;
  // stays empty on native turns.
  private upstreamEvents: DumpStreamEvent[] | null = null;
  private upstreamTargetApi: DumpTargetApi | null = null;
  private upstreamApiErrorEnvelope: { status: number; headers: Array<[string, string]>; body: Uint8Array | null } | null = null;
  private readonly requestLogConfig: DumpRequestLogConfig | null;

  constructor(
    private readonly apiKey: { readonly id: string },
    private readonly requestSnapshot: DumpRequestSnapshot,
    requestBody: Uint8Array | null,
    private readonly startedAt: number,
    private readonly bindings: DumpAccumulatorBindings = {},
  ) {
    this.recordId = ulid(startedAt);
    this.capturePayloads = bindings.capturePayloads ?? true;
    this.requestLogConfig = bindings.requestLog ?? null;
    this.requestLogEnabled = this.requestLogConfig?.enabled === true;
    this.requestByteLength = requestSnapshot.bodyByteLength ?? (requestBody?.byteLength ?? 0);
    this.requestStreamError = requestSnapshot.streamError ?? null;
    this.capturedRequestBody = Promise.resolve({ kind: 'bytes', bytes: EMPTY_BYTES });

    if (this.capturePayloads) {
      this.session = this.store().createSession(apiKey.id, this.recordId, startedAt);
      // When the caller hands over an eager buffer (e.g. WebSocket turns), start
      // capture immediately; streaming HTTP hosts pass `null` and drive
      // `beginRequestBody()` or `captureRequestBytes()`.
      if (requestBody !== null) {
        this.capturedRequestBody = settleHandled(this.session.captureRequestBytes(requestBody, contentTypeOf(requestSnapshot.headers)));
      }
      this.mutableExchanges = [];
      this.httpCaptureSession = createHttpCapture(this.mutableExchanges, this.session);
      this.httpCapture = this.httpCaptureSession.capture;
    } else {
      this.session = null;
      this.mutableExchanges = null;
      this.httpCaptureSession = null;
      this.httpCapture = undefined;
    }
  }

  get exchanges(): readonly DumpWriteExchange[] {
    return this.mutableExchanges ?? EMPTY_EXCHANGES;
  }

  // Streams inbound request chunks into dump storage, isolating any dump-sink
  // failure onto `capturedRequestBody` so the main request path is unaffected.
  // Without payload capture only the length and a read failure are kept.
  beginRequestBody(contentType: string): DumpInboundRequestHandle {
    let writer: DumpBodyWriter<DumpRequestBody> | null = this.session?.createRequestWriter(contentType) ?? null;
    let writerFailure: { readonly value: unknown } | null = null;

    return {
      write: async (chunk: Uint8Array): Promise<void> => {
        if (writer === null || chunk.byteLength === 0) return;
        try {
          await writer.write(chunk);
        } catch (error) {
          writerFailure = { value: error };
          const failedWriter = writer;
          writer = null;
          await failedWriter.abort(error).catch(() => {});
        }
      },
      finish: async (byteLength: number): Promise<void> => {
        this.requestByteLength = byteLength;
        if (writerFailure !== null) {
          this.capturedRequestBody = settleHandled(Promise.reject(writerFailure.value));
          return;
        }
        if (writer === null) return;
        const active = writer;
        writer = null;
        try {
          this.capturedRequestBody = Promise.resolve(await active.finish());
        } catch (error) {
          this.capturedRequestBody = settleHandled(Promise.reject(error));
        }
      },
      fail: async (error: unknown, streamError: string): Promise<void> => {
        this.requestByteLength = 0;
        this.requestStreamError = streamError;
        if (writer !== null) {
          const active = writer;
          writer = null;
          await active.abort(error).catch(() => {});
        }
        await this.session?.discard().catch(() => {});
        this.capturedRequestBody = Promise.resolve({ kind: 'bytes', bytes: EMPTY_BYTES });
      },
    };
  }

  // Captures a buffered inbound request (such as multipart), awaiting spill
  // completion before the caller parses it while isolating dump-sink failures.
  async captureRequestBytes(bytes: Uint8Array, contentType: string, streamError: string | null): Promise<void> {
    this.requestByteLength = bytes.byteLength;
    this.requestStreamError = streamError;
    if (this.session === null) return;
    const capture = settleHandled(this.session.captureRequestBytes(bytes, contentType));
    this.capturedRequestBody = capture;
    await capture.catch(() => {});
  }

  // Retires and deletes any staged files belonging to this request when it
  // terminates without calling `writeCaptured` (e.g. client abort before
  // response headers).
  async discard(): Promise<void> {
    await this.httpCaptureSession?.finalize().catch(() => {});
    await this.capturedRequestBody.catch(() => {});
    await this.session?.discard();
  }

  private repo(): DumpUpstreamLookup {
    return this.bindings.repo ?? getRepo();
  }

  private store(): DumpStore {
    return this.bindings.dumpStore ?? getDumpStore();
  }

  private broker(): DumpBroker {
    return this.bindings.dumpBroker ?? getDumpBroker();
  }

  // --- mid-flight hooks ---

  requestedModel(model: string): void {
    this.requestedModelName ??= model;
    this.model = model;
  }

  setUpstream(upstreamId: string): void {
    this.upstreamId = upstreamId;
  }

  setTtftMs(ms: number | null): void {
    if (ms !== null && this.ttftMs === null) {
      this.ttftMs = ms;
    }
  }

  setTpotUs(us: number | null): void {
    if (us !== null) {
      this.tpotUs = us;
    }
  }

  setUpstreamRequestId(id: string | null): void {
    if (id !== null && id.length > 0) {
      this.upstreamRequestId = id.slice(0, 128);
    }
  }

  beginFailoverAttempt(): void {
    this.attemptUpstreamErrorId = null;
  }

  markUpstreamAttemptError(upstreamId: string, status?: number | null, error?: string | null): void {
    this.attemptUpstreamErrorId = upstreamId;
    const attempts = this.failoverAttempts ?? (this.failoverAttempts = []);
    if (attempts.length < 16) {
      attempts.push({
        upstreamId,
        ...(status !== undefined ? { status } : {}),
        ...(error !== undefined ? { error: error === null ? null : oneLineError(error) } : {}),
      });
    }
  }

  consumeFailoverAttemptUpstreamError(): string | null {
    const upstreamId = this.attemptUpstreamErrorId;
    this.attemptUpstreamErrorId = null;
    return upstreamId;
  }

  error(kind: 'upstream' | 'gateway', upstream?: string): void {
    this.errorMeta = { kind };
    if (upstream !== undefined) this.upstreamId = upstream;
  }

  failed(reason: unknown): void {
    this.errorMeta = { kind: 'failed', reason: typeof reason === 'string' ? reason : oneLineError(reason) };
  }

  // Records one protocol frame when payload capture is enabled.
  frame(frame: ProtocolFrame<unknown>): void {
    if (!this.capturePayloads) return;
    (this.events ?? (this.events = [])).push({ frame, ts: Date.now() - this.startedAt });
  }

  // --- pre-translation upstream hooks ---

  setUpstreamTargetApi(api: DumpTargetApi): void {
    this.upstreamTargetApi = api;
  }

  upstreamFrame(frame: ProtocolFrame<unknown>): void {
    if (!this.capturePayloads) return;
    (this.upstreamEvents ?? (this.upstreamEvents = [])).push({ frame, ts: Date.now() - this.startedAt });
  }

  upstreamApiError(error: { status: number; headers: ReadonlyArray<readonly [string, string]>; body: Uint8Array | null }): void {
    if (!this.capturePayloads) return;
    this.upstreamApiErrorEnvelope = {
      status: error.status,
      headers: error.headers.map(([name, value]) => [name, value]),
      body: error.body,
    };
  }

  get sentPayloadBytes(): number {
    return this._sentPayloadBytes;
  }

  recordSentPayloadBytes(byteLength: number): void {
    this._sentPayloadBytes += byteLength;
  }

  success(identity: MeteredModelIdentity, quantities: UsageQuantities | null): void {
    this.model = identity.model;
    this.upstreamId = identity.upstream;
    if (quantities === null) return;
    const input = sumInputTokenQuantities(quantities);
    if (input !== null) {
      this.inputTokens = (this.inputTokens ?? 0) + input;
    }
    const output = outputTokenQuantity(quantities);
    if (output !== null) {
      this.outputTokens = (this.outputTokens ?? 0) + output;
    }
    this.cacheReadTokens += numericMetric(quantities, 'input_cache_read_tokens');
    this.cacheWriteTokens += numericMetric(quantities, 'input_cache_write_tokens');
    this.cacheWrite1hTokens += numericMetric(quantities, 'input_cache_write_1h_tokens');
  }

  recordUsageDetail(
    metrics: readonly UsageMetricRecord[],
    pricingSelector: NonNullable<RequestLogUsageDetail['pricingSelector']>,
    serviceTier?: string | null,
  ): void {
    if (metrics.length === 0) return;
    const computed = computeUsageDetailCost(metrics);
    const list = this.usageMetrics ?? (this.usageMetrics = []);
    list.push(...computed.pricedMetrics);
    if (Object.keys(pricingSelector).length > 0) {
      this.pricingSelector = pricingSelector;
    }
    if (serviceTier !== undefined) {
      this.serviceTier = serviceTier;
    }
    if (computed.totalCostUsd !== null) {
      if (this.costUsd === null) {
        this.costUsd = computed.totalCostUsd;
        this.costNanodollars = computed.totalCostNanodollars;
      } else {
        const summed = computeUsageDetailCost(list);
        this.costUsd = summed.totalCostUsd;
        this.costNanodollars = summed.totalCostUsd === null ? null : decimalUsdToNanodollars(summed.totalCostUsd);
      }
    }
  }

  // --- response-side: host persistence ---

  async writeAborted(status = 499): Promise<void> {
    if (!this.requestLogEnabled || this.requestLogConfig === null) return;
    await this.insertRequestLog({
      completedAt: Date.now(),
      status,
      streamed: false,
      payloadBytes: 0,
      errorMeta: null,
      aborted: true,
      hasDump: false,
    });
  }

  // Persists a response whose bytes were already captured inside the host's
  // single ReadableStream or WebSocket turn (no `response.body.tee()`).
  async writeCaptured(response: DumpResponseCaptureInput): Promise<void> {
    await this.httpCaptureSession?.finalize();

    const completedAt = Date.now();
    const ttftMs = response.streamed === true ? this.ttftMs : null;
    const resolvedUpstreamId = this.upstreamId ?? this.exchanges.at(-1)?.upstreamId ?? null;
    // Precedence: an explicit error stamp from pipeline execution wins;
    // otherwise a request-body read failure (operator-side payload didn't
    // arrive intact) outranks a response-body read failure. Both stream-
    // read failures surface as `kind: 'failed'`.
    const effectiveError: DumpErrorMeta | null = this.errorMeta
      ?? (this.requestStreamError !== null ? { kind: 'failed', reason: this.requestStreamError } : null)
      ?? (response.streamError !== null ? { kind: 'failed', reason: response.streamError } : null);

    if (this.capturePayloads) {
      await this.writeDump(response, { completedAt, ttftMs, resolvedUpstreamId, effectiveError });
    }

    if (this.requestLogEnabled && this.requestLogConfig !== null) {
      await this.insertRequestLog({
        completedAt,
        status: response.status,
        streamed: response.streamed === true,
        payloadBytes: response.payloadBytes,
        errorMeta: effectiveError,
        aborted: false,
        hasDump: this.capturePayloads,
        resolvedUpstreamId,
        ttftMs,
      });
    }
  }

  private async writeDump(response: DumpResponseCaptureInput, { completedAt, ttftMs, resolvedUpstreamId, effectiveError }: {
    readonly completedAt: number;
    readonly ttftMs: number | null;
    readonly resolvedUpstreamId: string | null;
    readonly effectiveError: DumpErrorMeta | null;
  }): Promise<void> {
    try {
      const responseBody: StoredDumpResponseBody = this.events !== null && this.events.length > 0
        ? { type: 'stream', events: this.events }
        : response.bytes.byteLength > 0 || response.streamError !== null
          ? { type: 'bytes', body: response.bytes }
          : { type: 'none' };

      const meta: DumpMetadata = {
        id: this.recordId,
        startedAt: this.startedAt,
        completedAt,
        method: this.requestSnapshot.method,
        path: this.requestSnapshot.path,
        status: response.status,
        upstream: resolvedUpstreamId === null ? null : await resolveUpstreamRef(this.repo(), resolvedUpstreamId),
        model: this.model,
        inputTokens: this.inputTokens,
        outputTokens: this.outputTokens,
        requestBytes: this.requestByteLength,
        responseBytes: response.payloadBytes,
        durationMs: completedAt - this.startedAt,
        ttftMs,
        error: effectiveError,
        targetApi: this.upstreamTargetApi,
      };

      const upstream = this.buildTranslatedUpstreamView();

      // Commit the row before publishing so subscribers fetching detail off the meta frame find it.
      const record: DumpWriteRecord = {
        capture: {
          exchanges: this.mutableExchanges ?? [],
          ...(response.rawCaptured ? {
            response: {
              body: {
                kind: 'bytes',
                bytes: response.bytes,
                ...(response.encoding === undefined ? {} : { encoding: response.encoding }),
              },
              complete: response.streamError === null,
              error: response.streamError,
            },
          } : {}),
        },
        meta,
        request: {
          method: this.requestSnapshot.method,
          path: this.requestSnapshot.path,
          headers: this.requestSnapshot.headers.map(([k, v]) => [k, v]),
          body: await this.capturedRequestBody,
        },
        response: {
          status: response.status,
          headers: response.headers.map(([k, v]) => [k, v]),
          body: responseBody,
          ...(upstream !== undefined ? { upstream } : {}),
        },
      };
      await this.store().put(this.apiKey.id, record);
      await this.broker().publish(this.apiKey.id, meta);
    } finally {
      // Any files adopted into `owned` by `put()` are unaffected; unreferenced
      // staged files (e.g. an aborted mid-upload exchange or a failed `put()`)
      // are retired and deleted immediately.
      await this.session?.discard().catch(() => {});
    }
  }

  private async insertRequestLog(args: {
    readonly completedAt: number;
    readonly status: number | null;
    readonly streamed: boolean;
    readonly payloadBytes: number;
    readonly errorMeta: DumpErrorMeta | null;
    readonly aborted: boolean;
    readonly hasDump: boolean;
    readonly resolvedUpstreamId?: string | null;
    readonly ttftMs?: number | null;
  }): Promise<void> {
    const config = this.requestLogConfig;
    const requestLogsRepo = this.repo().requestLogs;
    if (config === null || requestLogsRepo === undefined) return;

    const upstreamId = args.resolvedUpstreamId !== undefined
      ? args.resolvedUpstreamId
      : (this.upstreamId ?? this.exchanges.at(-1)?.upstreamId ?? null);
    const outcome = deriveOutcome(args.status, args.errorMeta, upstreamId, args.aborted);
    const failoverAttempts = this.failoverAttempts ?? [];
    const errorSummary = deriveErrorSummary(args.status, args.errorMeta, outcome, failoverAttempts);

    const usageDetail: RequestLogUsageDetail | null = this.usageMetrics !== null && this.usageMetrics.length > 0
      ? {
          ...(this.pricingSelector !== undefined ? { pricingSelector: this.pricingSelector } : {}),
          ...(this.serviceTier !== undefined ? { serviceTier: this.serviceTier } : {}),
          metrics: this.usageMetrics,
        }
      : null;

    const adminMeta: RequestLogAdminMeta = {
      ...(config.clientIp !== null ? { clientIp: config.clientIp } : {}),
      runtimeLocation: config.runtimeLocation,
      ...(this.upstreamRequestId !== null ? { upstreamRequestId: this.upstreamRequestId } : {}),
      ...(failoverAttempts.length > 0 ? { failoverAttempts } : {}),
      requestBytes: this.requestByteLength,
      responseBytes: args.payloadBytes,
    };

    const record: RequestLogRecord = {
      id: this.recordId,
      startedAt: this.startedAt,
      createdAt: args.completedAt,
      userId: config.userId,
      keyId: this.apiKey.id,
      upstreamId,
      method: this.requestSnapshot.method,
      path: this.requestSnapshot.path,
      operation: config.operation,
      requestedModel: this.requestedModelName,
      model: this.model,
      targetApi: this.upstreamTargetApi,
      isStream: args.streamed,
      status: args.status,
      outcome,
      durationMs: Math.max(0, args.completedAt - this.startedAt),
      ttftMs: args.ttftMs ?? null,
      tpotUs: args.streamed ? this.tpotUs : null,
      inputTokens: this.inputTokens ?? 0,
      outputTokens: this.outputTokens ?? 0,
      cacheReadTokens: this.cacheReadTokens,
      cacheWriteTokens: this.cacheWriteTokens,
      cacheWrite1hTokens: this.cacheWrite1hTokens,
      costNanodollars: this.costNanodollars,
      costUsd: this.costUsd,
      usageDetail,
      errorSummary,
      adminMeta,
      hasDump: args.hasDump,
    };

    await requestLogsRepo.insert(record);
  }

  // --- private: persist ---

  private buildTranslatedUpstreamView(): StoredDumpUpstreamResponse | undefined {
    // Native turns omit `record.response.upstream` and keep `meta.targetApi` null.
    if (this.upstreamTargetApi === null) return undefined;

    if (this.upstreamApiErrorEnvelope !== null) {
      return {
        status: this.upstreamApiErrorEnvelope.status,
        headers: this.upstreamApiErrorEnvelope.headers,
        body: this.upstreamApiErrorEnvelope.body === null
          ? { type: 'none' }
          : { type: 'bytes', body: { kind: 'bytes', bytes: this.upstreamApiErrorEnvelope.body } },
      };
    }

    const winningResponse = (
      this.upstreamId === null
        ? this.exchanges.at(-1)
        : this.exchanges.findLast(exchange => exchange.upstreamId === this.upstreamId)
          ?? this.exchanges.at(-1)
    )?.response ?? null;

    if (this.upstreamEvents !== null && this.upstreamEvents.length > 0) {
      return {
        status: winningResponse?.status ?? null,
        headers: winningResponse?.headers ?? [],
        body: { type: 'stream', events: this.upstreamEvents },
      };
    }

    if (winningResponse !== null) {
      return {
        status: winningResponse.status,
        headers: winningResponse.headers,
        body: isBlobEmpty(winningResponse.body)
          ? { type: 'none' }
          : { type: 'bytes', body: winningResponse.body },
      };
    }

    return undefined;
  }
}
