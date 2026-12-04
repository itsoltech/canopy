import { BOT_READ_ATTACHMENT_TOOL } from "@canopy/domain";
import { authorizeBotProjectCall, currentBotProjectIds } from "../core/bot-project-access.ts";
import type { GatewayCore, GatewayCoreOptions } from "../core/core.ts";
import { platformError } from "./errors.ts";
import { botPlatform, localBotMessageArgs } from "./platform.ts";
import { usesBotProjectScope } from "./project-targets.ts";
import { readBotAttachmentResult } from "./read-attachment.ts";
import { resolveBotThreadPlacement } from "./start-thread-placement.ts";
import type { BotTurn, StoredCall, ToolResult } from "./types.ts";

/** A recovered call must pass today's access checks before disclosing a previous result. */
export async function replayBotPlatform(
  core: GatewayCore,
  options: GatewayCoreOptions,
  turn: BotTurn,
  call: StoredCall,
): Promise<ToolResult> {
  if (
    call.tool.source === "platform" &&
    (call.tool.name === "read_conversation_history" ||
      (call.tool.name === BOT_READ_ATTACHMENT_TOOL && readBotAttachmentResult(call.result)))
  )
    return botPlatform(core, options, turn, call);

  if (!usesBotProjectScope(call)) return call.result;

  try {
    const scope = await currentBotProjectIds(core, turn);

    if (!scope) return call.result;

    if (call.tool.readOnly) return botPlatform(core, options, turn, call);

    const target = await resolveBotThreadPlacement(
      core,
      turn,
      {
        ...call,
        arguments: localBotMessageArgs(core, call.tool.name, call.arguments),
      },
      scope,
    );

    await authorizeBotProjectCall(core, turn, target, scope);

    return call.result;
  } catch (error) {
    return platformError(error);
  }
}
