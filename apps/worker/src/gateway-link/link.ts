import type { MessageInitShape } from "@bufbuild/protobuf";
import { workerDiagnostics } from "../diagnostics/worker.ts";
import { Code, ConnectError, createClient } from "@connectrpc/connect";
import {
  HelloSchema,
  type AgentPreviewCommand,
  type AgentPreviewEvent,
  workerFrameBytes,
  WorkerLinkService,
  type GatewayMessage,
  type EventAck,
  gatewayFrameBytes,
  type Welcome,
} from "@canopy/contracts";
import { WorkerLinkChannel, createGrpcClientTransport, type GrpcClientOptions } from "@canopy/transport";
import { workerMessage, type WorkerPayloadInit } from "./messages.ts";
import { MIN_WORKER_LINK_PROTOCOL, WORKER_LINK_PROTOCOL } from "@canopy/domain/release/protocol";
import { HeartbeatEcho } from "@canopy/domain/diagnostics";

export interface GatewayLinkOptions {
  /** e.g. https://gateway.example.com */
  readonly baseUrl: string;
  readonly credential: string;
  readonly hello: MessageInitShape<typeof HelloSchema>;
  /** Extra trusted CA (PEM) for a self-hosted gateway. */
  readonly ca?: string | Buffer;
  readonly fingerprint?: string;
  readonly pingIntervalMs?: number;
  readonly welcomeTimeoutMs?: number | undefined;
  readonly signal?: AbortSignal;
  /** Durable journals held after a legacy gateway's ingest drain; resumed by a safe Welcome. */
  readonly heldThreads?: readonly string[];
}

interface WriteOptions {
  signal?: AbortSignal | undefined;
  replay?: boolean;
  lane?: "data";
  /** Encoded ThreadEvent length from its SQLite journal row. */
  eventBytes?: number;
}

function eventFrameBytes(eventBytes: number) {
  // WorkerMessage.thread_event (field 12) has a one-byte key and a varint length.
  let size = eventBytes + 2;

  for (let n = eventBytes; n >= 128; n = Math.floor(n / 128)) size++;

  return size;
}

/** The worker side of one WorkerLinkService.Connect stream, after a successful handshake. */
export interface GatewayLink {
  readonly welcome: Welcome;
  /** A separate HTTP/2 session, shared only by this link's preview RPCs. */
  previewStream?(
    id: string,
    events: AsyncIterable<AgentPreviewEvent>,
    signal: AbortSignal,
  ): AsyncIterable<AgentPreviewCommand>;
  /** Gateway messages after Welcome. Ends when the stream ends; throws ConnectError on failure. */
  readonly messages: AsyncIterable<GatewayMessage>;
  /** Consecutive ACKs already buffered after the frame just consumed, up to 32 frames including the first. */
  takeBufferedAcks?(): EventAck[];
  /** Resolves when the stream ends; carries the error if it ended abnormally. */
  readonly closed: Promise<{ error?: ConnectError }>;
  readonly heldThreads?: ReadonlySet<string>;
  send(payload: WorkerPayloadInit, replay?: boolean): void;
  write?(payload: WorkerPayloadInit, options?: WriteOptions): Promise<void>;
  /** Cancels both directions when the application has stopped reading. */
  cancel?(): void;
  /** Half-closes the request stream. The gateway ends the call in response. */
  close(): void;
}

function previewClient(
  options: GrpcClientOptions,
  credential: string,
  streamId: string,
  signal: AbortSignal,
): NonNullable<GatewayLink["previewStream"]> {
  const client = createClient(
    WorkerLinkService,
    createGrpcClientTransport({ ...options, idleConnectionTimeoutMs: 30_000 }),
  );

  return (id, events, watchSignal) =>
    client.preview(events, {
      headers: {
        authorization: `Bearer ${credential}`,
        "canopy-preview-stream": streamId,
        "canopy-preview-id": id,
      },
      signal: AbortSignal.any([signal, watchSignal]),
    });
}

/** Opens the bidi stream, sends Hello and waits for Welcome. Rejects with ConnectError on auth/handshake failure. */
export async function openGatewayLink(
  options: GatewayLinkOptions,
): Promise<GatewayLink & Required<Pick<GatewayLink, "write" | "takeBufferedAcks">>> {
  const transportOptions = {
    baseUrl: options.baseUrl,
    ...(options.fingerprint && { fingerprint: options.fingerprint }),
    ...(options.ca !== undefined && { ca: options.ca }),
    ...(options.pingIntervalMs !== undefined && { pingIntervalMs: options.pingIntervalMs }),
  };

  const client = createClient(WorkerLinkService, createGrpcClientTransport(transportOptions));

  const outbound = new WorkerLinkChannel(workerFrameBytes, true, ({ payload }) =>
    payload.case === "threadEvent" || payload.case === "interactionRequest" ? payload.value.threadId : undefined,
  );

  outbound.push(
    workerMessage({
      case: "hello",
      value: {
        workerLinkProtocol: WORKER_LINK_PROTOCOL,
        minWorkerLinkProtocol: MIN_WORKER_LINK_PROTOCOL,
        ...options.hello,
      },
    }),
  );

  const call = new AbortController();
  const signal = options.signal ? AbortSignal.any([call.signal, options.signal]) : call.signal;

  const deadline =
    options.welcomeTimeoutMs === undefined
      ? undefined
      : setTimeout(
          () => call.abort(new ConnectError("WorkerLink Welcome timed out", Code.Unavailable)),
          options.welcomeTimeoutMs,
        );

  const responses = client
    .connect(outbound, {
      headers: { authorization: `Bearer ${options.credential}` },
      signal,
    })
    [Symbol.asyncIterator]();

  let first: IteratorResult<GatewayMessage>;

  try {
    first = await responses.next();
  } catch (error) {
    outbound.close();
    throw ConnectError.from(call.signal.reason ?? error);
  } finally {
    clearTimeout(deadline);
  }

  if (first.done || first.value.payload.case !== "welcome") {
    outbound.close();
    throw new ConnectError("gateway did not answer Hello with Welcome", Code.FailedPrecondition);
  }

  const inbound = new WorkerLinkChannel(gatewayFrameBytes, false);

  const echo =
    first.value.payload.value.diagnosticsV1 && options.hello.capabilities?.includes("diagnostics_v1")
      ? new HeartbeatEcho()
      : undefined;

  const report = echo
    ? setInterval(() => {
        if (outbound.closed) return;
        const value = echo.batch();

        if (
          first.value?.payload.case === "welcome" &&
          first.value.payload.value.workerDiagnosticsV1 &&
          workerDiagnostics.enabled
        )
          workerDiagnostics.measurements.report(value);

        outbound.push(workerMessage({ case: "diagnostics", value }));
      }, 30_000)
    : undefined;

  if (echo && first.value.payload.value.workerDiagnosticsV1) workerDiagnostics.measurements.reset();

  report?.unref();

  const streamId = first.value.payload.value.previewStreamId;

  const closed = receiveGatewayMessages(responses, inbound, echo, signal).finally(() => {
    clearInterval(report);
    call.abort();
    outbound.close();
  });

  const heldThreads = new Set(first.value.payload.value.isolatedEventIngest ? [] : options.heldThreads);

  return {
    welcome: first.value.payload.value,
    messages: inbound,
    ...(streamId && { previewStream: previewClient(transportOptions, options.credential, streamId, signal) }),
    takeBufferedAcks() {
      const acks: EventAck[] = [];

      while (acks.length < 31) {
        const next = inbound.takeIf(({ payload }) => payload.case === "eventAck");

        if (next?.payload.case !== "eventAck") break;
        acks.push(next.payload.value);
      }

      return acks;
    },
    closed,
    heldThreads,
    send(payload, replay = false) {
      if (payload.case === "threadEvent" && heldThreads.has(payload.value.threadId ?? "")) return;

      const measured =
        echo && payload.case === "heartbeat"
          ? { ...payload, value: { ...payload.value, echoSequence: echo.send() } }
          : payload;

      if (!outbound.push(workerMessage(measured))) {
        throw new ConnectError("gateway link is closed", Code.Unavailable);
      }

      if (payload.case === "threadEvent")
        workerDiagnostics.sent(payload.value.threadId ?? "", payload.value.journalSeq ?? 0n, replay);
    },
    async write(payload, { replay = false, lane, eventBytes, signal: admission } = {}) {
      if (payload.case === "threadEvent" && heldThreads.has(payload.value.threadId ?? "")) return;

      const size = payload.case === "threadEvent" && eventBytes !== undefined ? eventFrameBytes(eventBytes) : undefined;

      const writeSignal = admission ? AbortSignal.any([signal, admission]) : signal;

      if (!(await outbound.write(workerMessage(payload), writeSignal, size, lane)))
        throw new ConnectError("gateway link is closed", Code.Unavailable);

      if (payload.case === "threadEvent")
        workerDiagnostics.sent(payload.value.threadId ?? "", payload.value.journalSeq ?? 0n, replay);
    },
    cancel: () => call.abort(),
    close: () => outbound.close(),
  };
}

export function writeWorkerFrame(link: GatewayLink, payload: WorkerPayloadInit, options?: WriteOptions) {
  if (link.write) return link.write(payload, options);

  return link.send(payload, options?.replay);
}

async function receiveGatewayMessages(
  responses: AsyncIterator<GatewayMessage>,
  inbound: WorkerLinkChannel<GatewayMessage>,
  echo?: HeartbeatEcho,
  signal?: AbortSignal,
): Promise<{ error?: ConnectError }> {
  try {
    for (let next = await responses.next(); !next.done; next = await responses.next()) {
      if (next.value.payload.case === "heartbeatEcho") {
        echo?.receive(next.value.payload.value.sequence);
        continue;
      }

      await inbound.write(next.value, signal);
    }

    inbound.close();

    return {};
  } catch (cause) {
    const error = ConnectError.from(cause);
    inbound.close(error);

    return { error };
  }
}
