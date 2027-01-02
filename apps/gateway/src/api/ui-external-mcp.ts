import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Code, ConnectError, type HandlerContext } from "@connectrpc/connect";
import { coreState } from "../core/core-context.ts";
import type { GatewayCore } from "../core/core.ts";
import { ownerActor } from "./actor.ts";
import type { UiHandlers } from "./ui-service.ts";

export const EXTERNAL_MCP_ADMIN_METHODS = [
  "GetExternalMcp",
  "UpdateExternalMcp",
  "ManageExternalMcpAuthorization",
  "ManageWebhooks",
];

export function mayManageExternalMcp(core: GatewayCore, context: HandlerContext) {
  const actor = ownerActor(core, context);

  return actor?.authKind === "localService" || (actor?.authKind === "device" && actor.clientKind === "desktop");
}

function requireOwner(core: GatewayCore, context: HandlerContext) {
  if (!mayManageExternalMcp(core, context))
    throw new ConnectError(
      "This device can’t manage these settings. Use Canopy on the web or desktop.",
      Code.PermissionDenied,
    );
}

function service(core: GatewayCore, context: HandlerContext) {
  requireOwner(core, context);
  const { externalMcp } = core[coreState];

  if (!externalMcp)
    throw new ConnectError("These settings are unavailable. Connect to a SQLite gateway.", Code.FailedPrecondition);

  return externalMcp;
}

export function externalMcpHandlers(
  core: GatewayCore,
): Pick<UiHandlers, "getExternalMcp" | "updateExternalMcp" | "manageExternalMcpAuthorization" | "manageWebhooks"> {
  return {
    getExternalMcp: async (_request, context) => {
      requireOwner(core, context);

      return core[coreState].externalMcp?.status() ?? create(ui.ExternalMcpStatusSchema);
    },
    updateExternalMcp: (request, context) => service(core, context).update(request),
    manageExternalMcpAuthorization: (request, context) => service(core, context).manage(request),
    manageWebhooks: (request, context) => service(core, context).options.webhooks.manage(request, context.signal),
  };
}
