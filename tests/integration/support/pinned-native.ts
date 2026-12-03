import type { PinnedEvents, PinnedNative } from "../../../apps/mobile/src/api/pinned-fetch.ts";

export interface StartedCall {
  id: string;
  url: string;
  method: string;
  headers: Record<string, string>;
  body: Uint8Array | null;
  pin: string;
}

type Handlers = { [Name in keyof PinnedEvents]: Set<PinnedEvents[Name]> };

type ProbeResult = Awaited<ReturnType<PinnedNative["probe"]>>;

const base64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");

/**
 * Stands in for the `CanopyPinnedFetch` Expo module at the bridge: events carry the same shapes the
 * Swift and Kotlin modules emit, including body chunks as standard padded base64.
 */
export class FakePinnedNative implements PinnedNative {
  readonly started: StartedCall[] = [];
  readonly canceled: string[] = [];
  readonly probes: { host: string; port: number; pin: string; timeoutMs: number; id: string }[] = [];
  readonly canceledProbes: string[] = [];
  resets = 0;
  /** Replaces the default "start succeeded and waits for scripted events" behavior. */
  onStart: ((call: StartedCall) => Promise<void>) | undefined;
  onCancel: ((id: string) => void) | undefined;
  onProbe: ((id: string) => Promise<ProbeResult>) | undefined;

  readonly #handlers: Handlers = {
    onResponse: new Set(),
    onData: new Set(),
    onEnd: new Set(),
    onError: new Set(),
  };

  start(
    id: string,
    url: string,
    method: string,
    headers: Record<string, string>,
    body: Uint8Array | null,
    pin: string,
  ) {
    const call = { id, url, method, headers, body, pin };
    this.started.push(call);

    return this.onStart ? this.onStart(call) : Promise.resolve();
  }

  cancel(id: string) {
    this.canceled.push(id);
    this.onCancel?.(id);
  }

  reset() {
    this.resets++;
  }

  cancelProbe(id: string) {
    this.canceledProbes.push(id);
  }

  probe(host: string, port: number, pin: string, timeoutMs: number, id: string) {
    this.probes.push({ host, port, pin, timeoutMs, id });

    return this.onProbe ? this.onProbe(id) : Promise.resolve({ ok: true, fingerprint: pin });
  }

  addListener<Name extends keyof PinnedEvents>(name: Name, listener: PinnedEvents[Name]) {
    const handlers: Set<PinnedEvents[Name]> = this.#handlers[name];
    handlers.add(listener);

    return { remove: () => handlers.delete(listener) };
  }

  listeners() {
    return Object.values(this.#handlers).reduce((total, handlers) => total + handlers.size, 0);
  }

  lastId() {
    const call = this.started.at(-1);

    if (!call) throw new Error("No native call started");

    return call.id;
  }

  response(id: string, fingerprint: string, status = 200, headers: Record<string, string> = {}) {
    for (const handler of this.#handlers.onResponse) handler({ id, status, headers, fingerprint });
  }

  data(id: string, chunk: Uint8Array) {
    this.encoded(id, base64(chunk));
  }

  /** A chunk exactly as the bridge delivers it. */
  encoded(id: string, data: string) {
    for (const handler of this.#handlers.onData) handler({ id, data });
  }

  end(id: string) {
    for (const handler of this.#handlers.onEnd) handler({ id });
  }

  error(id: string, kind: string, code?: string) {
    for (const handler of this.#handlers.onError)
      handler({ id, kind, message: "native detail", ...(code !== undefined && { code }) });
  }
}

/** Irregular slice sizes, including empty chunks, so frames and envelope headers straddle chunk boundaries. */
const SLICES = [1, 0, 5, 3, 7, 0, 2, 64, 13, 4096];

/** Relays a real HTTP exchange through the fake bridge the way the native modules do: headers, base64 chunks, end. */
export function relayToServer(native: FakePinnedNative, fingerprint: string) {
  const requests = new Map<string, AbortController>();
  native.onCancel = (id) => requests.get(id)?.abort();
  native.onStart = async (call) => {
    const controller = new AbortController();
    requests.set(call.id, controller);
    void relay(native, call, fingerprint, controller.signal).finally(() => requests.delete(call.id));
  };
}

async function relay(native: FakePinnedNative, call: StartedCall, fingerprint: string, signal: AbortSignal) {
  try {
    const response = await fetch(call.url, {
      method: call.method,
      headers: call.headers,
      ...(call.body && { body: call.body.slice() }),
      signal,
    });

    const headers: Record<string, string> = {};
    response.headers.forEach((value, key) => {
      headers[key] = value;
    });
    native.response(call.id, fingerprint, response.status, headers);
    const reader = response.body!.getReader();
    let slice = 0;

    for (;;) {
      const { done, value } = await reader.read();

      if (done) break;

      for (let offset = 0; offset < value.length;) {
        const size = SLICES[slice++ % SLICES.length]!;
        native.data(call.id, value.subarray(offset, offset + size));
        offset += size;
        await Promise.resolve();
      }
    }

    native.end(call.id);
  } catch {
    if (!signal.aborted) native.error(call.id, "io", "ECONNRESET");
  }
}
