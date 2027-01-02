import { isMessage, type Message } from "@bufbuild/protobuf";
import { bots, ui } from "@canopy/contracts";
import { Code, ConnectError, createRouterTransport, type Interceptor } from "@connectrpc/connect";
import { gatewayRpcMethods } from "../api/gateway-rpc-policy.ts";
import { uiRoutes } from "../api/ui-service.ts";
import { threadCreationSource } from "../api/ui-threads.ts";
import type { GatewayCore } from "../core/core.ts";
import { isExternalMcpMethod, isExternalMcpStreamMethod } from "./tools.ts";

/** Consume one snapshot on the server side so the watch generator always releases its subscriptions. */
async function* snapshotOnly(messages: AsyncIterable<Message>) {
  let selected: Message | undefined;

  for await (const message of messages) {
    const snapshot =
      (isMessage(message, ui.ThreadUpdateSchema) && message.change.case === "snapshot") ||
      (isMessage(message, bots.BotConversationSchema) && !!message.bot);

    if (snapshot) {
      selected = message;
      break;
    }
  }

  if (selected) yield selected;
}

const mcpCatalog: Interceptor = (next) => async (request) => {
  const { method, service } = request;
  const policy = gatewayRpcMethods.get(method);

  const allowed =
    method.methodKind === "unary"
      ? isExternalMcpMethod(method.localName)
      : method.methodKind === "server_streaming" && isExternalMcpStreamMethod(method.localName);

  if (service !== ui.GatewayService || policy?.auth !== "ownerUi" || !allowed)
    throw new ConnectError("This operation is unavailable over MCP.", Code.PermissionDenied);

  if (method === ui.GatewayService.method.createThread)
    request.contextValues.set(threadCreationSource, { createdByMcp: true });

  const response = await next(request);

  return response.stream ? { ...response, message: snapshotOnly(response.message) } : response;
};

/** The OAuth listener authenticates MCP calls. This private transport applies the tool catalog and UI guards. */
export function externalMcpApi(core: GatewayCore, admission: Interceptor) {
  return createRouterTransport(uiRoutes(core), {
    router: { interceptors: [mcpCatalog, admission, core.diagnostics.interceptor] },
  });
}
