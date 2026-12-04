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

/** Whether calls of a domain service go to its own path or, on an older gateway, to GatewayService. */
type ServicePath = "domain" | "gateway";

/**
 * An older gateway serves only GatewayService and answers a domain path with Unimplemented before any handler runs.
 * Until a service is known to be served, that answer repeats the call once as the GatewayService twin, and later
 * calls of the service go straight there. Once a domain path has succeeded, Unimplemented is the handler's own
 * answer and is never repeated. GatewayService and all other calls pass through unchanged.
 */
export function uiServiceFallback(transport: Transport): Transport {
  const paths = new Map<string, ServicePath>();

  const domainTwin = <M extends DescMethod>(method: M) => {
    const twin = ui.gatewayMethodOf(method);

    return twin === method ? undefined : twin;
  };

  /** Records an attempt's failure; true when the call should be repeated on GatewayService. */
  const fallsBack = (service: string, cause: unknown) => {
    if (ConnectError.from(cause).code !== Code.Unimplemented) return false;

    // A gateway can be replaced by an older one while this client lives: the next call checks again.
    if (paths.get(service) === "domain") {
      paths.delete(service);

      return false;
    }

    paths.set(service, "gateway");

    return true;
  };

  const unary: Transport["unary"] = async (method, signal, timeoutMs, header, input, contextValues) => {
    const twin = domainTwin(method);
    const service = method.parent.typeName;

    if (!twin) return transport.unary(method, signal, timeoutMs, header, input, contextValues);

    if (paths.get(service) === "gateway") return transport.unary(twin, signal, timeoutMs, header, input, contextValues);

    try {
      const response = await transport.unary(method, signal, timeoutMs, header, input, contextValues);
      paths.set(service, "domain");

      return response;
    } catch (cause) {
      if (!fallsBack(service, cause)) throw cause;

      return transport.unary(twin, signal, timeoutMs, header, input, contextValues);
    }
  };

  const stream: Transport["stream"] = async (method, signal, timeoutMs, header, input, contextValues) => {
    const twin = domainTwin(method);
    const service = method.parent.typeName;

    // UI streams are server streams with one request; only those can be repeated.
    if (!twin || method.methodKind !== "server_streaming")
      return transport.stream(method, signal, timeoutMs, header, input, contextValues);

    if (paths.get(service) === "gateway")
      return transport.stream(twin, signal, timeoutMs, header, input, contextValues);
    const requests: typeof input extends AsyncIterable<infer I> ? I[] : never = [];

    for await (const request of input) requests.push(request);

    async function* replay() {
      yield* requests;
    }

    const retry = () => transport.stream(twin, signal, timeoutMs, header, replay(), contextValues);
    let response: Awaited<ReturnType<typeof retry>>;

    try {
      response = await transport.stream(method, signal, timeoutMs, header, replay(), contextValues);
    } catch (cause) {
      if (!fallsBack(service, cause)) throw cause;

      return retry();
    }

    const first = response.message[Symbol.asyncIterator]();

    // Depending on the protocol, the status of an unknown path can also arrive as the first read.
    async function* messages() {
      try {
        let next: Awaited<ReturnType<typeof first.next>>;

        try {
          next = await first.next();
        } catch (cause) {
          if (!fallsBack(service, cause)) throw cause;
          yield* (await retry()).message;

          return;
        }

        paths.set(service, "domain");

        for (; !next.done; next = await first.next()) yield next.value;
      } finally {
        await first.return?.();
      }
    }

    return { ...response, message: messages() };
  };

  return { unary, stream };
}
