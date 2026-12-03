import { Code, ConnectError, type HandlerContext } from "@connectrpc/connect";
import { localService } from "./actor.ts";
import { GATEWAY_RPC_POLICY, gatewayRpcMethods } from "./gateway-rpc-policy.ts";
import { stream, type Handler } from "./routed-context.ts";
import type { UiHandlers } from "./ui-service.ts";

type Policies = typeof GATEWAY_RPC_POLICY;

type LocalServiceOnlyMethod = {
  [K in keyof Policies]: Policies[K]["auth"] extends "localServiceOnly" ? K : never;
}[keyof Policies];

const LOG_SOURCE = "Log sources require the private local service channel";
const APP_CONTROL = "Only the Canopy app on this computer can open its control channel";

/** What any other caller hears. A new `localServiceOnly` method does not compile without its entry. */
const LOCAL_SERVICE_REFUSALS: Record<LocalServiceOnlyMethod, string> = {
  watchDiagnosticsLogSource: LOG_SOURCE,
  replyDiagnosticsLogSource: LOG_SOURCE,
  watchAppControl: APP_CONTROL,
  reportAppControl: APP_CONTROL,
  openThreadFile: "Open files from the Canopy app on this computer.",
  revealThreadFile: "Reveal files from the Canopy app on this computer.",
};

const isLocalServiceOnly = (name: string): name is LocalServiceOnlyMethod => name in LOCAL_SERVICE_REFUSALS;

export function requireLocalService(context: HandlerContext, message: string) {
  if (!localService(context)) throw new ConnectError(message, Code.PermissionDenied);
}

/**
 * Enforces `auth: "localServiceOnly"` from GATEWAY_RPC_POLICY before the handler runs: only the BFF actor of
 * the process listener passes. Devices, linked peers and requests without an actor are refused. Handlers keep
 * their own role checks.
 */
export function withLocalServicePolicy<H extends Partial<UiHandlers>>(handlers: H): H {
  // SAFETY: Entries are replaced by wrappers that call the same handler with the same arguments.
  const own = handlers as Record<string, Handler>;

  for (const [method, policy] of gatewayRpcMethods) {
    if (policy.auth !== "localServiceOnly") continue;

    if (!isLocalServiceOnly(method.localName)) throw new Error(`${method.name} has no local-service refusal`);
    const message = LOCAL_SERVICE_REFUSALS[method.localName];
    const handler = own[method.localName];

    // Without a handler the router answers Unimplemented.
    if (!handler) continue;

    own[method.localName] =
      method.methodKind === "server_streaming"
        ? async function* (request, context) {
            requireLocalService(context, message);
            yield* stream(handler, request, context);
          }
        : (request, context) => {
            requireLocalService(context, message);

            return handler(request, context);
          };
  }

  return handlers;
}
