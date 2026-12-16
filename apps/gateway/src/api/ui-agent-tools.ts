import { Code, ConnectError } from "@connectrpc/connect";
import type { GatewayCore } from "../core/core.ts";
import { guard, toConnectError } from "./ui-errors.ts";
import type { UiHandlers } from "./ui-service.ts";

export function agentToolsHandlers(
  core: GatewayCore,
): Pick<
  UiHandlers,
  | "installAgentTool"
  | "refreshAgentTools"
  | "runAgentTool"
  | "setAgentToolEnabled"
  | "watchCodexVoice"
  | "watchAgentPreview"
  | "ackAgentPreview"
  | "sendAgentPreviewInput"
> {
  return {
    installAgentTool: (request) => guard(() => core.installAgentTool(request)),
    refreshAgentTools: (request) => guard(() => core.refreshAgentTools(request)),
    runAgentTool: (request) => guard(() => core.runAgentTool(request)),
    setAgentToolEnabled: (request) => guard(() => core.setAgentToolEnabled(request)),
    watchCodexVoice: async function* (request, context) {
      if (context.protocolName === "canopy.link" && (request.discordRouteId || request.discordAccountId))
        throw new ConnectError("Start Discord voice on the bot’s home gateway.", Code.PermissionDenied);

      try {
        yield* core.voice.watch(request, context.signal);
      } catch (cause) {
        throw toConnectError(cause);
      }
    },
    watchAgentPreview: async function* (request, context) {
      if (context.protocolName === "canopy.link" && request.browserHandoffId)
        throw new ConnectError("Take control on the thread’s home gateway.", Code.PermissionDenied);

      try {
        yield* core.agentPreviews.watch(request, context.signal);
      } catch (cause) {
        throw toConnectError(cause);
      }
    },
    sendAgentPreviewInput: (request) => guard(() => core.agentPreviews.input(request)),
    ackAgentPreview: (request) => guard(() => core.agentPreviews.acknowledge(request)),
  };
}
