import { decodeBase64 } from "./base64";
import { ProbeError } from "./route-probe";
import type { PinnedTransport } from "./routes";
import { streamResponse } from "./stream-response";

type ResponseEvent = { id: string; status: number; headers: Record<string, string>; fingerprint: string };

type DataEvent = { id: string; data: string };

type EndEvent = { id: string };

type ErrorEvent = { id: string; kind: string; message: string; code?: string };

export type PinnedEvents = {
  onResponse: (event: ResponseEvent) => void;
  /** `data` is one standard, padded base64 chunk. */
  onData: (event: DataEvent) => void;
  onEnd: (event: EndEvent) => void;
  onError: (event: ErrorEvent) => void;
};

/** The `CanopyPinnedFetch` Expo module contract shared by the Swift and Kotlin implementations. */
export interface PinnedNative {
  start(
    id: string,
    url: string,
    method: string,
    headers: Record<string, string>,
    body: Uint8Array | null,
    pin: string,
  ): Promise<void>;
  cancel(id: string): void;
  reset(): void;
  cancelProbe(id: string): void;
  probe(
    host: string,
    port: number,
    pin: string,
    timeoutMs: number,
    id: string,
  ): Promise<{ ok: boolean; fingerprint?: string; code?: string; kind?: string }>;
  addListener<Name extends keyof PinnedEvents>(name: Name, listener: PinnedEvents[Name]): { remove(): void };
}

export interface PinnedTiming {
  /** Every watched stream starts with a snapshot, which brings its headers; none in this time means a dead connection. */
  streamResponseMs: number;
  probeMs: number;
}

const TIMING: PinnedTiming = { streamResponseMs: 40_000, probeMs: 2000 };

const PIN_CHANGED = "Computer certificate changed. Pair this phone again.";

const UNREACHABLE = "Could not connect to this computer. Check the network, then try again.";

/** The native domain and code stay in the text, so a screenshot is enough to diagnose a failure. */
const withCode = (text: string, code?: string) => (code ? `${text} (${code})` : text);

function failure(event: ErrorEvent) {
  if (event.kind === "pin") return new ProbeError("pin", PIN_CHANGED);

  return new ProbeError(
    event.code ?? "unknown",
    withCode(event.kind === "io" ? "Connection interrupted. Try again." : UNREACHABLE, event.code),
  );
}

interface RequestHandlers {
  onResponse: (event: ResponseEvent) => void;
  onData: (event: DataEvent) => void;
  onEnd: (event: EndEvent) => void;
  onError: (event: ErrorEvent) => void;
}

/** Single shared native listener table per transport: O(1) chunk dispatch instead of O(N) fan-out across requests. */
class PinnedEventDispatcher {
  readonly #handlers = new Map<string, RequestHandlers>();
  #subscriptions: { remove(): void }[] = [];

  constructor(private readonly native: PinnedNative) {}

  register(id: string, handlers: RequestHandlers): () => void {
    if (this.#handlers.size === 0) this.#attach();
    this.#handlers.set(id, handlers);

    return () => {
      this.#handlers.delete(id);

      if (this.#handlers.size === 0) this.#detach();
    };
  }

  #attach() {
    this.#subscriptions = [
      this.native.addListener("onResponse", (event) => this.#handlers.get(event.id)?.onResponse(event)),
      this.native.addListener("onData", (event) => this.#handlers.get(event.id)?.onData(event)),
      this.native.addListener("onEnd", (event) => this.#handlers.get(event.id)?.onEnd(event)),
      this.native.addListener("onError", (event) => this.#handlers.get(event.id)?.onError(event)),
    ];
  }

  #detach() {
    for (const subscription of this.#subscriptions) subscription.remove();
    this.#subscriptions = [];
  }
}

export function createPinnedTransport(native: PinnedNative, timing: PinnedTiming = TIMING): PinnedTransport {
  let sequence = 0;
  const dispatcher = new PinnedEventDispatcher(native);

  return {
    probe: (origin, fingerprint, signal, timeoutMs = timing.probeMs) =>
      probePinned(native, `probe-${++sequence}`, origin, fingerprint, signal, timeoutMs),
    fetch: (url, init, fingerprint) =>
      fetchPinned(native, dispatcher, timing, `canopy-${++sequence}`, url, init, fingerprint),
    reset: () => native.reset(),
  };
}

/** Streaming Fetch adapter for Connect. TLS pinning runs natively before request bytes leave the phone. */
function fetchPinned(
  native: PinnedNative,
  dispatcher: PinnedEventDispatcher,
  timing: PinnedTiming,
  id: string,
  url: string,
  init: RequestInit | undefined,
  fingerprint: string,
): Promise<Response> {
  init?.signal?.throwIfAborted();
  const headers: Record<string, string> = {};
  new Headers(init?.headers).forEach((value, key) => {
    headers[key] = value;
  });
  const body = init?.body;
  const bytes = body instanceof Uint8Array ? body : null;

  if (body && !(body instanceof Uint8Array)) throw new Error("Pinned Connect requests require binary protobuf.");

  return new Promise((resolve, reject) => {
    let controller: ReadableStreamDefaultController<Uint8Array>;
    let finished = false;
    let unregister: (() => void) | undefined;

    const cleanup = () => {
      finished = true;
      clearTimeout(waiting);
      init?.signal?.removeEventListener("abort", abort);
      unregister?.();
      unregister = undefined;
    };

    const fail = (error: Error) => {
      if (finished) return;
      cleanup();
      native.cancel(id);
      controller.error(error);
      reject(error);
    };

    const abort = () => fail(new Error("Request canceled"));

    // Only a stream is safe to give up on early: unary calls may run long, and they are never replayed anyway.
    const streaming = headers["content-type"]?.startsWith("application/connect+");

    const waiting = streaming
      ? setTimeout(() => fail(new ProbeError("timeout", withCode(UNREACHABLE, "timeout"))), timing.streamResponseMs)
      : undefined;

    const stream = new ReadableStream<Uint8Array>({
      start(value) {
        controller = value;
      },
      cancel() {
        if (!finished) {
          cleanup();
          native.cancel(id);
        }
      },
    });

    unregister = dispatcher.register(id, {
      onResponse: (event) => {
        if (finished) return;

        if (event.fingerprint && event.fingerprint !== fingerprint) {
          fail(new ProbeError("pin", PIN_CHANGED));

          return;
        }

        clearTimeout(waiting);
        resolve(streamResponse(stream, event));
      },
      onData: (event) => {
        if (finished) return;
        let chunk: Uint8Array;

        try {
          chunk = decodeBase64(event.data);
        } catch {
          fail(new Error("Connection interrupted. Try again."));

          return;
        }

        if (chunk.byteLength) controller.enqueue(chunk);
      },
      onEnd: () => {
        if (finished) return;
        cleanup();
        controller.close();
      },
      onError: (event) => {
        fail(failure(event));
      },
    });
    init?.signal?.addEventListener("abort", abort, { once: true });

    if (init?.signal?.aborted) {
      abort();

      return;
    }

    void native
      .start(id, url, init?.method ?? "POST", headers, bytes, fingerprint)
      .catch(() => fail(new Error("Could not start secure request.")));
  });
}

async function probePinned(
  native: PinnedNative,
  id: string,
  origin: string,
  fingerprint: string,
  signal: AbortSignal | null | undefined,
  timeoutMs: number,
) {
  signal?.throwIfAborted();
  const url = new URL(origin);
  const abort = () => native.cancelProbe(id);
  signal?.addEventListener("abort", abort, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;

  // The native timeout covers connect and handshake; this one also covers a name lookup that never ends.
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new ProbeError("timeout")), timeoutMs);
  });

  const result = await Promise.race([
    native.probe(url.hostname.replace(/^\[|\]$/g, ""), Number(url.port || 443), fingerprint, timeoutMs, id),
    late,
  ]).finally(() => {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
    native.cancelProbe(id);
  });

  signal?.throwIfAborted();

  if (!result.ok || result.fingerprint !== fingerprint)
    throw new ProbeError(result.ok || result.kind === "pin" ? "pin" : (result.code ?? "unknown"));
}
