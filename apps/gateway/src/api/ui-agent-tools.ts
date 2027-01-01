import { Code, ConnectError } from "@connectrpc/connect";
import { BotAutomationPreviews } from "../core/bot-automation-preview.ts";
import { resetThreadBrowser } from "../core/browser-reset.ts";
import type { GatewayCore } from "../core/core.ts";
import { actorUserId, ownerActor } from "./actor.ts";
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
  | "resetThreadBrowser"
  | "ackAgentPreview"
  | "sendAgentPreviewInput"
> {
  const botPreviews = new BotAutomationPreviews(core);

  return {
    installAgentTool: (request) => guard(() => core.installAgentTool(request)),
    refreshAgentTools: (request) => guard(() => core.refreshAgentTools(request)),
    runAgentTool: (request, context) => guard(() => core.runAgentTool(request, context.signal)),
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
        if (request.botId || request.botTurnId)
          yield* botPreviews.watch(actorUserId(core, context), request, context.signal);
        else yield* core.agentPreviews.watch(request, context.signal);
      } catch (cause) {
        throw toConnectError(cause);
      }
    },
    resetThreadBrowser: (request, context) =>
      guard(async () => {
        if (!ownerActor(core, context))
          throw new ConnectError("Reset the browser on the thread’s home gateway.", Code.PermissionDenied);

        return resetThreadBrowser(core, request, context.signal);
      }),
    sendAgentPreviewInput: (request) => guard(() => core.agentPreviews.input(request)),
    ackAgentPreview: (request) => guard(() => core.agentPreviews.acknowledge(request)),
  };
}
