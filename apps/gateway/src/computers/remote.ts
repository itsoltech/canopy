import { detachDatabaseScope } from "../database-runner.ts";
import { fromBinary, toBinary, type DescMethod, type Message, type MessageInitShape } from "@bufbuild/protobuf";
import { computerLink as link } from "@canopy/contracts";
import { AsyncChannel } from "@canopy/transport";
import { Code, ConnectError } from "@connectrpc/connect";
import { Match } from "effect";
import { setImmediate as nextTurn } from "node:timers/promises";
import { nodesOf } from "./remote-ids.ts";
import { methodNamed, requireHomeDeviceAccess, SERVED, THREAD_SECRET_METHODS } from "./remote-policy.ts";
import { remoteResponseError, remoteWireError } from "./remote-error.ts";
import { syncDecode, syncEncode } from "./sync-codec.ts";
import type { PreviewLink } from "./preview-link.ts";
import type { LinkOutput } from "./link-output.ts";
import { linkFailure } from "./link-session.ts";
import type { RpcObservation } from "../diagnostics/collector.ts";
import { messageKind } from "../diagnostics/message-kind.ts";

export { mapIds, nodesOf, qualify, unqualify } from "./remote-ids.ts";

export {
  BOT_METHODS,
  linkedMessage,
  methodNamed,
  MOVE_METHODS,
  MovedError,
  movedItems,
  SERVED,
  UPDATE_METHODS,
  WORKER_SETTINGS,
} from "./remote-policy.ts";

/**
 * Stage 2 of docs/linked-computers.md: GatewayService calls proxied to a thread's home gateway over the
 * pinned link. Payloads are chunked below the link's 64 KiB frame limit; nothing is queued for a peer
 * that is not connected, and a dropped connection fails every call on it at once.
 */
const CHUNK = 32 * 1024;

/** Reassembled message limit (attachments and transcript blobs are the large ones). */
const MAX_MESSAGE = 48 * 1024 * 1024;

/** Calls one connection may run on this gateway at the same time. */
const MAX_SERVED = 64;

export const PREVIEW_METHODS = new Set(["WatchAgentPreview", "SendAgentPreviewInput", "AckAgentPreview"]);

/** Routing metadata is fixed for every chunk of a call. It is never inferred from payload ids. */
export type RelayRoute = { targetNodeId: string; originNodeId: string; relayHops: number };

export const DIRECT_ROUTE: RelayRoute = { targetNodeId: "", originNodeId: "", relayHops: 0 };

export type RemoteServe = (
  method: DescMethod,
  request: Message,
  signal: AbortSignal,
  peerNodeId?: string,
  route?: RelayRoute,
) => AsyncIterable<Message>;

type Frame = MessageInitShape<typeof link.LinkFrameSchema>;

// ------------------------------------------------------------------ calls over one connection

function* chunks(bytes: Uint8Array): Generator<{ data: Uint8Array; more: boolean }> {
  if (!bytes.length) {
    yield { data: bytes, more: false };

    return;
  }

  for (let at = 0; at < bytes.length; at += CHUNK)
    yield { data: bytes.subarray(at, at + CHUNK), more: at + CHUNK < bytes.length };
}

function join(parts: Uint8Array[]): Uint8Array {
  if (parts.length === 1) return parts[0]!;
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;

  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }

  return out;
}

type Outgoing = {
  direct: boolean;
  channel: AsyncChannel<Uint8Array>;
  parts: Uint8Array[];
  size: number;
  streaming: boolean;
  limit: number;
};

type Served = { method: string; route: RelayRoute; parts: Uint8Array[]; size: number; abort?: AbortController };

/** Both directions of remote calls on one link connection. Call ids are per direction. */
export class RemoteCalls {
  preview?: PreviewLink;
  #next = 1n;
  #outgoing = new Map<bigint, Outgoing>();
  #served = new Map<bigint, Served>();
  #closed = false;
  #departure: string | undefined;
  constructor(
    private readonly options: {
      send: (frame: Frame, grant?: AbortSignal) => void;
      write: (frame: Frame, signal: AbortSignal, grant?: AbortSignal) => Promise<void>;
      serve?: RemoteServe | undefined;
      name: () => string;
      allowed: () => Promise<boolean>;
      responseSignal?: (method: DescMethod) => AbortSignal | undefined;
      observe?: (method: DescMethod) => RpcObservation | undefined;
    },
  ) {}

  get busy() {
    return this.#outgoing.size > 0 || this.#served.size > 0;
  }

  /** Keep the primary link's authorization, routing, diagnostics and per-call lifecycle. */
  forPreview(output: LinkOutput) {
    return new RemoteCalls({
      ...this.options,
      send: (frame, grant) => output.pushFrame(frame, grant),
      write: (frame, signal, grant) => output.writeFrame(frame, signal, grant),
    });
  }

  get closed() {
    return this.#closed || Boolean(this.#departure);
  }

  /** End subscriptions and refuse new calls; accepted update commands may still return their acknowledgement. */
  presence(state: string) {
    this.#departure = state === "connected" ? undefined : state;

    if (!this.#departure) return;
    this.preview?.reset();

    for (const call of this.#outgoing.values()) {
      if (call.streaming) call.channel.close();
      else if (!["updating", "restarting"].includes(this.#departure)) call.channel.close(this.#away());
    }
  }

  #away() {
    const state = Match.value(this.#departure).pipe(
      Match.when("sleeping", () => "asleep"),
      Match.when("shutting_down", () => "offline"),
      Match.orElse((value) => value),
    );

    return new ConnectError(
      `${this.options.name()} is ${state}. Available when it reconnects.`,
      Code.FailedPrecondition,
      {
        "canopy-error-scope": "computer",
      },
    );
  }

  async *call(
    method: DescMethod,
    request: Message,
    signal: AbortSignal,
    route: RelayRoute = DIRECT_ROUTE,
  ): AsyncGenerator<Message> {
    requireHomeDeviceAccess(request);

    if (route.targetNodeId || route.originNodeId || route.relayHops) {
      if (THREAD_SECRET_METHODS.has(method.name))
        throw new ConnectError("Thread secrets require a direct connection to their computer", Code.PermissionDenied);

      if (method.parent.typeName === link.ConfigSyncService.typeName)
        throw new ConnectError("Configuration sharing requires a direct connection", Code.PermissionDenied);
    }

    if (this.#departure) throw this.#away();

    if (this.#closed) throw this.#disconnected();

    if (this.preview && PREVIEW_METHODS.has(method.name)) {
      const session = await this.preview.open(signal);
      yield* session.call(method, request, signal, route);

      return;
    }

    if (this.#outgoing.size >= MAX_SERVED)
      throw new ConnectError("Too many calls to this computer at once", Code.ResourceExhausted);
    const id = this.#next++;
    const preview = method.name === "WatchAgentPreview";
    const limit = preview ? 2 * 1024 * 1024 + 32 * 1024 : MAX_MESSAGE;

    const channel = new AsyncChannel<Uint8Array>({
      maxItems: preview ? 2 : 256,
      maxBytes: preview ? limit : 64 * 1024 * 1024,
      overflow: () =>
        new ConnectError(
          preview
            ? "Preview fell behind. Reopen it to continue."
            : "Linked subscription fell behind; resume from its checkpoint",
          Code.DataLoss,
        ),
    });

    this.#outgoing.set(id, {
      channel,
      parts: [],
      size: 0,
      streaming: method.methodKind !== "unary",
      limit,
      direct: !route.targetNodeId,
    });

    const stop = () =>
      channel.close(
        signal.reason instanceof ConnectError
          ? signal.reason
          : new ConnectError(`${this.options.name()} did not answer in time`, Code.DeadlineExceeded),
      );

    signal.addEventListener("abort", stop, { once: true });

    try {
      if (signal.aborted) {
        stop();
        signal.throwIfAborted();
      }

      for (const { data, more } of chunks(toBinary(method.input, request)))
        await this.options.write(
          {
            body: { case: "remoteRequest", value: { callId: id, method: method.name, payload: data, more, ...route } },
          },
          signal,
        );

      for await (const bytes of channel) yield syncDecode(method.output, bytes, `link.${method.name}`);
    } finally {
      signal.removeEventListener("abort", stop);

      // Still registered: the caller stopped before the end. The home aborts its side.
      if (this.#outgoing.delete(id) && !this.#closed)
        this.options.send({ body: { case: "remoteCancel", value: { callId: id } } });
    }
  }

  receive(body: link.LinkFrame["body"]) {
    if (body.case === "remoteResponse") this.#response(body.value);
    else if (body.case === "remoteRequest") this.#request(body.value);
    else if (body.case === "remoteCancel") {
      this.#served.get(body.value.callId)?.abort?.abort();
      this.#served.delete(body.value.callId);
    }
  }

  #response(r: link.RemoteResponse) {
    const call = this.#outgoing.get(r.callId);

    if (!call) return;

    if (r.end) {
      this.#outgoing.delete(r.callId);
      call.channel.close(remoteResponseError(r, call.direct));

      return;
    }

    call.size += r.payload.length;

    if (call.size > call.limit) {
      call.channel.close(new ConnectError("Response is too large", Code.ResourceExhausted));

      return;
    }

    call.parts.push(r.payload);

    if (!r.more) {
      const bytes = join(call.parts);

      if (!call.channel.push(bytes, bytes.length)) {
        this.#outgoing.delete(r.callId);
        this.options.send({ body: { case: "remoteCancel", value: { callId: r.callId } } });
      }

      call.parts = [];
      call.size = 0;
    }
  }

  #request(r: link.RemoteRequest) {
    let call = this.#served.get(r.callId);

    if (call?.abort) return;

    if (!call) {
      if (this.preview && PREVIEW_METHODS.has(r.method)) {
        this.#end(r.callId, { code: Code.FailedPrecondition, message: "Preview requires its own connection" });

        return;
      }

      if (this.#served.size >= MAX_SERVED) {
        this.#end(r.callId, { code: Code.ResourceExhausted, message: "Too many calls from this computer at once" });

        return;
      }

      call = {
        method: r.method,
        route: { targetNodeId: r.targetNodeId, originNodeId: r.originNodeId, relayHops: r.relayHops },
        parts: [],
        size: 0,
      };
      this.#served.set(r.callId, call);
    }

    if (
      call.method !== r.method ||
      call.route.targetNodeId !== r.targetNodeId ||
      call.route.originNodeId !== r.originNodeId ||
      call.route.relayHops !== r.relayHops
    ) {
      this.#served.delete(r.callId);
      this.#end(r.callId, { code: Code.InvalidArgument, message: "Call routing changed between chunks" });

      return;
    }

    call.size += r.payload.length;

    if (call.size > MAX_MESSAGE) {
      this.#served.delete(r.callId);
      this.#end(r.callId, { code: Code.ResourceExhausted, message: "Request is too large" });

      return;
    }

    call.parts.push(r.payload);

    if (r.more) return;
    const abort = new AbortController();
    call.abort = abort;
    const bytes = join(call.parts);
    call.parts = [];
    void detachDatabaseScope(() =>
      this.#serve(r.callId, call.method, bytes, abort.signal, call.route).finally(() => {
        if (this.#served.get(r.callId) === call) this.#served.delete(r.callId);
      }),
    );
  }

  async #serve(id: bigint, name: string, bytes: Uint8Array, signal: AbortSignal, route: RelayRoute) {
    let sent = 0;
    let sentBytes = 0;
    let observation: RpcObservation | undefined;
    let grant: AbortSignal | undefined;
    const abort = () => observation?.finish(Code.Canceled);

    try {
      const method = SERVED.has(name) ? methodNamed(name) : undefined;

      if (!method || !this.options.serve)
        throw new ConnectError("This computer does not share that action", Code.Unimplemented);

      if (!route.targetNodeId || route.relayHops === 1) observation = this.options.observe?.(method);
      observation?.message("request", bytes.length);
      signal.addEventListener("abort", abort, { once: true });

      if (signal.aborted) abort();

      // Unlink closes the connection first; this keeps a race from serving a revoked peer.
      if (!(await this.options.allowed()))
        throw new ConnectError("This computer is no longer linked", Code.PermissionDenied);
      const request = fromBinary(method.input, bytes);
      requireHomeDeviceAccess(request);

      if (nodesOf(method.input, request).size)
        throw new ConnectError("Calls through another computer are not supported", Code.InvalidArgument);
      const responseSignal = this.options.responseSignal?.(method);
      grant = responseSignal ? AbortSignal.any([signal, responseSignal]) : undefined;
      const servingSignal = grant ?? signal;
      servingSignal.throwIfAborted();

      for await (const message of this.options.serve(method, request, servingSignal, undefined, route)) {
        if (signal.aborted || this.#closed) return;
        servingSignal.throwIfAborted();
        const encoded = syncEncode(method.output, message, `link.${method.name}`);
        observation?.message("response", encoded.length, messageKind(message));

        for (const { data, more } of chunks(encoded)) {
          if (signal.aborted || this.#closed) return;
          servingSignal.throwIfAborted();
          await this.options.write(
            { body: { case: "remoteResponse", value: { callId: id, payload: data, more } } },
            servingSignal,
            grant,
          );
          sentBytes += data.byteLength;

          if (sentBytes >= 1024 * 1024 && sentBytes - data.byteLength < 1024 * 1024)
            console.debug("Computer link bulk transfer", { method: name, bytes: sentBytes, frames: sent + 1 });

          // A ready snapshot generator must let HTTP/2 drain before filling the bounded link queue.
          if (++sent % 16 === 0) await nextTurn(undefined, { signal: servingSignal });
        }
      }

      if (!signal.aborted) {
        servingSignal.throwIfAborted();
        this.#end(id, undefined, grant);
      }
    } catch (error) {
      observation?.finish(ConnectError.from(error).code);

      if (!signal.aborted) {
        console.warn("Computer link RPC failed", {
          method: name,
          bytes: sentBytes,
          frames: sent,
          ...linkFailure(error),
        });
        this.#end(id, remoteWireError(error), grant);
      }
    } finally {
      signal.removeEventListener("abort", abort);
      observation?.finish(signal.aborted ? Code.Canceled : 0);
    }
  }

  #end(id: bigint, error?: ReturnType<typeof remoteWireError>, grant?: AbortSignal) {
    if (!this.#closed)
      this.options.send({ body: { case: "remoteResponse", value: { callId: id, end: true, ...error } } }, grant);
  }

  close() {
    if (this.#closed) return;
    this.#closed = true;
    this.preview?.reset();

    for (const call of this.#outgoing.values()) call.channel.close(this.#disconnected());
    this.#outgoing.clear();

    for (const call of this.#served.values()) call.abort?.abort();
    this.#served.clear();
  }

  /** Local-only provenance: a peer's RemoteResponse cannot supply error metadata. */
  #disconnected() {
    return new ConnectError(`${this.options.name()} disconnected`, Code.Unavailable, {
      "canopy-link-closed": "true",
    });
  }
}
