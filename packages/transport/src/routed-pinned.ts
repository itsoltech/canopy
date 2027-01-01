import { Code, ConnectError, type Interceptor, type Transport } from "@connectrpc/connect";
import { createRoutedGrpcClient } from "./client.ts";
import { pinnedCertificate } from "./pinned.ts";

export interface PinnedRoutes {
  fingerprint: string;
  addresses: string[];
}

/** A verified route is reused; a background probe may move to a better one this often (ms). */
const REVALIDATE_MS = 30_000;
const PROBE_MS = 2000;

export function pinnedOrigins(addresses: readonly string[]) {
  if (!addresses.length || addresses.length > 32) throw new Error("Use between 1 and 32 gateway addresses");

  return [
    ...new Set(
      addresses.map((address) => {
        const url = new URL(address);

        if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash)
          throw new Error("Use an HTTPS gateway origin without credentials or a path");

        return url.origin;
      }),
    ),
  ];
}

function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason);

  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

function pinnedPool(initial: PinnedRoutes, interceptors: Interceptor[]) {
  const fingerprint = initial.fingerprint.toLowerCase();

  if (!/^[a-f0-9]{64}$/.test(fingerprint)) throw new Error("Use the full SHA-256 gateway fingerprint");
  const bootstrap = pinnedOrigins(initial.addresses);
  let addresses = bootstrap;
  let last = "";
  const transports = new Map<string, ReturnType<typeof createRoutedGrpcClient>>();
  let current: { address: string; transport: Transport; checked: number } | undefined;
  let probing: Promise<Transport> | undefined;
  let pending: AbortController | undefined;

  function activate(address: string, certificate: string) {
    let client = transports.get(address);

    if (!client) {
      client = createRoutedGrpcClient({
        baseUrl: address,
        ca: certificate,
        fingerprint,
        interceptors,
        connectTimeoutMs: 1500,
        // A failed PING ends a half-open session after sleep or a route change.
        pingIntervalMs: 10_000,
      });
      transports.set(address, client);
    }

    last = address;
    current = { address, transport: client.transport, checked: Date.now() };

    return client.transport;
  }

  // Race only TLS probes. An announcement can replace the candidates while callers share this probe.
  async function verify() {
    const timeout = AbortSignal.timeout(PROBE_MS);

    try {
      while (!timeout.aborted) {
        const complete = new AbortController();
        pending = complete;
        const deadline = AbortSignal.any([complete.signal, timeout]);

        const race = Promise.any(
          addresses.map(async (address) => ({
            address,
            certificate: await pinnedCertificate(address, fingerprint, deadline),
          })),
        );

        const selected = await abortable(race, deadline).catch(() => undefined);

        // Even a winning probe may have been withdrawn before this continuation runs.
        if (complete.signal.aborted) continue;

        if (!selected) break;

        return activate(selected.address, selected.certificate);
      }

      // A failed background probe keeps a working route. Only a failing call drops it.
      throw new ConnectError("The gateway is not available over its pinned TLS connection", Code.Unavailable);
    } finally {
      pending?.abort();
      pending = undefined;
      probing = undefined;
    }
  }

  const probe = () => (probing ??= verify());

  async function select(signal?: AbortSignal, timeoutMs = PROBE_MS) {
    if (current) {
      if (Date.now() - current.checked >= REVALIDATE_MS) {
        current.checked = Date.now();
        probe().catch(() => {});
      }

      return current.transport;
    }

    const deadline = AbortSignal.any([
      ...(signal ? [signal] : []),
      AbortSignal.timeout(Math.max(1, Math.min(PROBE_MS, timeoutMs))),
    ]);

    try {
      return await abortable(probe(), deadline);
    } catch (cause) {
      if (signal?.aborted) signal.throwIfAborted();

      if (cause instanceof ConnectError) throw cause;
      throw new ConnectError("The gateway is not available over its pinned TLS connection", Code.Unavailable);
    }
  }

  /**
   * A dead route reports Unavailable (failed connect or PING), or Canceled when its session closes under a call
   * the caller did not abort. The next call probes again.
   */
  const failed = (transport: Transport, cause: unknown, signal: AbortSignal | undefined) => {
    const code = ConnectError.from(cause).code;

    if (current?.transport === transport && (code === Code.Unavailable || (code === Code.Canceled && !signal?.aborted)))
      current = undefined;
  };

  function update(routes: PinnedRoutes) {
    if (routes.fingerprint.toLowerCase() !== fingerprint || !routes.addresses.length) return;
    // Keep invitation addresses as a bootstrap fallback when network announcements change.
    const next = [...new Set([...pinnedOrigins(routes.addresses), ...bootstrap])].slice(0, 32);

    if (next.length === addresses.length && next.every((address, i) => address === addresses[i])) return;
    addresses = next;
    pending?.abort();

    if (current && !addresses.includes(current.address)) current = undefined;

    for (const [address, client] of transports) {
      if (addresses.includes(address)) continue;
      transports.delete(address);
      client.retire();
    }
  }

  return { select, failed, update, connection: () => ({ fingerprint, addresses: [...addresses], lastAddress: last }) };
}

/**
 * Select a verified route before sending. Never replay an RPC that might have committed.
 * Probing every call cost each RPC fresh TLS handshakes to every address; the selected route is kept until a
 * call on it reports Unavailable or a background probe prefers another. Each new connection of a route's
 * transport still checks the pin (client.ts), so reuse never sends the token to an unverified peer.
 */
export function routedPinnedTransport(initial: PinnedRoutes, token?: string, interceptors: Interceptor[] = []) {
  const { select, failed, update, connection } = pinnedPool(initial, interceptors);

  const authorize = (init: ConstructorParameters<typeof Headers>[0]) => {
    const header = new Headers(init);

    if (token) header.set("authorization", `Bearer ${token}`);

    return header;
  };

  const unary: Transport["unary"] = async (...args) => {
    const started = Date.now();
    const timeoutMs = args[2] ?? 3000;
    const transport = await select(args[1], timeoutMs);
    args[2] = Math.max(1, timeoutMs - (Date.now() - started));
    args[3] = authorize(args[3]);

    try {
      return await transport.unary(...args);
    } catch (cause) {
      failed(transport, cause, args[1]);
      throw cause;
    }
  };

  const stream: Transport["stream"] = async (...args) => {
    const transport = await select(args[1]);
    args[3] = authorize(args[3]);

    const response = await transport.stream(...args).catch((cause: unknown) => {
      failed(transport, cause, args[1]);
      throw cause;
    });

    return { ...response, message: observeReads(response.message, (cause) => failed(transport, cause, args[1])) };
  };

  return {
    transport: { unary, stream } satisfies Transport,
    update,
    connection,
  };
}

/** Observe the pending Connect read directly. Preserve return/throw so cancellation can drain the same iterator. */
export function observeReads<T>(messages: AsyncIterable<T>, failed: (cause: unknown) => void): AsyncIterable<T> {
  return {
    [Symbol.asyncIterator]() {
      const iterator = messages[Symbol.asyncIterator]();

      return {
        async next() {
          try {
            return await iterator.next();
          } catch (cause) {
            failed(cause);
            throw cause;
          }
        },
        ...(iterator.return && { return: iterator.return.bind(iterator) }),
        ...(iterator.throw && { throw: iterator.throw.bind(iterator) }),
      };
    },
  };
}
