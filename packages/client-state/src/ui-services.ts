import type { DescMethod } from "@bufbuild/protobuf";
import { Code, ConnectError, createClient, type Client, type Transport } from "@connectrpc/connect";
import { ui } from "@canopy/contracts";

/** Typed clients of the domain-scoped UI services (docs/ui-api.md, "Usługi domenowe"). */
export interface UiDomainClients {
  bots: Client<typeof ui.BotService>;
  github: Client<typeof ui.GitHubService>;
  diagnostics: Client<typeof ui.DiagnosticsService>;
  computers: Client<typeof ui.ComputerService>;
  connectors: Client<typeof ui.ConnectorService>;
  threads: Client<typeof ui.ThreadService>;
}

/** Clients over `transport`; wrap it with uiServiceFallback when the gateway may be older than this client. */
export function uiDomainClients(transport: Transport): UiDomainClients {
  return {
    bots: createClient(ui.BotService, transport),
    github: createClient(ui.GitHubService, transport),
    diagnostics: createClient(ui.DiagnosticsService, transport),
    computers: createClient(ui.ComputerService, transport),
    connectors: createClient(ui.ConnectorService, transport),
    threads: createClient(ui.ThreadService, transport),
  };
}

const PROBE_TIMEOUT_MS = 2500;
const NONE: ReadonlySet<string> = new Set();

type Served = Promise<ReadonlySet<string>>;

/** The method to send and, for a domain path, the capabilities read that chose it. */
interface Route<M> {
  method: M;
  probe?: Served;
}

/**
 * Waits for the shared capabilities read within one caller's signal and deadline. Leaving early never cancels the
 * read itself: other callers may still wait for it.
 */
function within<T>(shared: Promise<T>, signal: AbortSignal | undefined, timeoutMs: number | undefined): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => finish(() => reject(ConnectError.from(signal?.reason, Code.Canceled)));

    const timer =
      timeoutMs === undefined
        ? undefined
        : setTimeout(
            () => finish(() => reject(new ConnectError("the operation timed out", Code.DeadlineExceeded))),
            timeoutMs,
          );

    function finish(settle: () => void) {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      settle();
    }

    if (signal?.aborted) return abort();
    signal?.addEventListener("abort", abort, { once: true });
    shared.then(
      (value) => finish(() => resolve(value)),
      (cause: unknown) => finish(() => reject(cause)),
    );
  });
}

/**
 * Sends a domain call on its own path only when the gateway lists the service in
 * `ClientCapabilities.domain_ui_services`; otherwise it goes out as the GatewayService twin. The side-effect-free
 * capabilities read happens once per transport and before the first domain call, so no call is ever sent twice.
 * Waiting for it counts against the caller's signal and deadline; an expired call is never sent.
 * A failed read or a domain path answering Unimplemented, also mid-stream, makes the next domain call read them again.
 * GatewayService and all other calls pass through unchanged.
 */
export function uiServiceFallback(transport: Transport): Transport {
  let served: Served | undefined;

  function capabilities(): Served {
    if (served) return served;

    const probe: Served = transport
      .unary(ui.GatewayService.method.getClientCapabilities, undefined, PROBE_TIMEOUT_MS, undefined, {}, undefined)
      .then(
        (response) => new Set(response.message.domainUiServices),
        (cause: unknown) => {
          // A gateway that predates the handshake serves only GatewayService; any other failure is read again later.
          if (ConnectError.from(cause).code !== Code.Unimplemented && served === probe) served = undefined;

          return NONE;
        },
      );

    served = probe;

    return probe;
  }

  /** The route of `method`, chosen within the caller's budget, and the budget left for the call itself. */
  async function route<M extends DescMethod>(
    method: M,
    signal: AbortSignal | undefined,
    timeoutMs: number | undefined,
  ) {
    const twin = ui.gatewayMethodOf(method);

    if (!twin || twin === method) return { route: { method }, timeoutMs };
    const started = Date.now();
    const probe = capabilities();
    const domain = (await within(probe, signal, timeoutMs)).has(method.parent.typeName);

    if (timeoutMs === undefined) return { route: domain ? { method, probe } : { method: twin }, timeoutMs };
    const left = timeoutMs - (Date.now() - started);

    if (left <= 0) throw new ConnectError("the operation timed out", Code.DeadlineExceeded);

    return { route: domain ? { method, probe } : { method: twin }, timeoutMs: left };
  }

  /** A domain path answering Unimplemented: an older gateway may have taken over, so read the capabilities again. */
  function forget(route: Route<DescMethod>, cause: unknown) {
    // Only the read that chose this path: a late failure must not drop a newer read already in flight.
    if (route.probe && served === route.probe && ConnectError.from(cause).code === Code.Unimplemented)
      served = undefined;
  }

  /** Stream messages that report a mid-stream Unimplemented to `forget`, unchanged and never replayed. */
  async function* watched<T>(messages: AsyncIterable<T>, sent: Route<DescMethod>) {
    try {
      yield* messages;
    } catch (cause) {
      forget(sent, cause);
      throw cause;
    }
  }

  const unary: Transport["unary"] = async (method, signal, timeoutMs, header, input, contextValues) => {
    const { route: sent, timeoutMs: left } = await route(method, signal, timeoutMs);

    try {
      return await transport.unary(sent.method, signal, left, header, input, contextValues);
    } catch (cause) {
      forget(sent, cause);
      throw cause;
    }
  };

  const stream: Transport["stream"] = async (method, signal, timeoutMs, header, input, contextValues) => {
    const { route: sent, timeoutMs: left } = await route(method, signal, timeoutMs);

    try {
      const response = await transport.stream(sent.method, signal, left, header, input, contextValues);

      return sent.probe ? { ...response, message: watched(response.message, sent) } : response;
    } catch (cause) {
      forget(sent, cause);
      throw cause;
    }
  };

  return { unary, stream };
}
