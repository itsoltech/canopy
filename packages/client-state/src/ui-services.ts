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

/**
 * Sends a domain call on its own path only when the gateway lists the service in
 * `ClientCapabilities.domain_ui_services`; otherwise it goes out as the GatewayService twin. The side-effect-free
 * capabilities read happens once per transport and before the first domain call, so no call is ever sent twice.
 * A failed read or a domain path answering Unimplemented makes the next domain call read them again.
 * GatewayService and all other calls pass through unchanged.
 */
export function uiServiceFallback(transport: Transport): Transport {
  let served: Promise<ReadonlySet<string>> | undefined;

  function capabilities() {
    served ??= transport
      .unary(ui.GatewayService.method.getClientCapabilities, undefined, PROBE_TIMEOUT_MS, undefined, {}, undefined)
      .then(
        (response) => new Set(response.message.domainUiServices),
        (cause: unknown) => {
          // A gateway that predates the handshake serves only GatewayService; any other failure is read again later.
          if (ConnectError.from(cause).code !== Code.Unimplemented) served = undefined;

          return NONE;
        },
      );

    return served;
  }

  /** The method to send: the domain method when served, else its GatewayService twin, else `method` itself. */
  async function target<M extends DescMethod>(method: M): Promise<M> {
    const twin = ui.gatewayMethodOf(method);

    if (!twin || twin === method) return method;

    return (await capabilities()).has(method.parent.typeName) ? method : twin;
  }

  /** A domain path answering Unimplemented: an older gateway may have taken over, so read the capabilities again. */
  function forget(method: DescMethod, cause: unknown) {
    const twin = ui.gatewayMethodOf(method);

    if (twin && twin !== method && ConnectError.from(cause).code === Code.Unimplemented) served = undefined;
  }

  const unary: Transport["unary"] = async (method, signal, timeoutMs, header, input, contextValues) => {
    const sent = await target(method);

    try {
      return await transport.unary(sent, signal, timeoutMs, header, input, contextValues);
    } catch (cause) {
      forget(sent, cause);
      throw cause;
    }
  };

  const stream: Transport["stream"] = async (method, signal, timeoutMs, header, input, contextValues) => {
    const sent = await target(method);

    try {
      return await transport.stream(sent, signal, timeoutMs, header, input, contextValues);
    } catch (cause) {
      forget(sent, cause);
      throw cause;
    }
  };

  return { unary, stream };
}
