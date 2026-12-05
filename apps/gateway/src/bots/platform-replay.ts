import { BOT_READ_ATTACHMENT_TOOL } from "@canopy/domain";
import { platformError } from "./errors.ts";
import { botPlatform, localBotMessageArgs } from "./platform.ts";
import type { BotPlatformHost } from "./ports.ts";
import { usesBotProjectScope } from "./project-targets.ts";
import { readBotAttachmentResult } from "./read-attachment.ts";
import { resolveBotThreadPlacement } from "./start-thread-placement.ts";
import type { BotTurn, StoredCall, ToolResult } from "./types.ts";

/** A recovered call must pass today's access checks before disclosing a previous result. */
export async function replayBotPlatform(host: BotPlatformHost, turn: BotTurn, call: StoredCall): Promise<ToolResult> {
  if (
    call.tool.source === "platform" &&
    (call.tool.name === "read_conversation_history" ||
      call.tool.name === "read_bot_operation" ||
      (call.tool.name === BOT_READ_ATTACHMENT_TOOL && readBotAttachmentResult(call.result)))
  )
    return botPlatform(host, turn, call);

  if (!usesBotProjectScope(call)) return call.result;

  try {
    const scope = await host.currentProjectIds(turn);

    if (!scope) return call.result;

    if (call.tool.readOnly) return await botPlatform(host, turn, call);

    const target = await resolveBotThreadPlacement(
      host,
      turn,
      {
        ...call,
        arguments: localBotMessageArgs(host, call.tool.name, call.arguments),
      },
      scope,
    );

    await host.authorizeProjectCall(turn, target, scope);

    return call.result;
  } catch (error) {
    return platformError(error);
  }
}
