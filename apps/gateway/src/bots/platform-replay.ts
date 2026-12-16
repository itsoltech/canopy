import { batchToolNames } from "./tool-origin.ts";
import { Predicate } from "effect";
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
  if (call.tool.source === "platform" && batchToolNames.has(call.tool.name)) {
    if (call.tool.name === "get_connector_batch") return botPlatform(host, turn, call);
    const result = call.result;

    if (!Predicate.hasProperty(result, "batch_id") || !Predicate.isString(result.batch_id)) return result;
    const id = result.batch_id;

    return host.bots.run((s) => s.batchRead({ owner: host.userId, turn, call }, id)).catch(platformError);
  }

  if (
    call.tool.source === "platform" &&
    (call.tool.name === "list_connectors" ||
      call.tool.name === "list_vault_grants" ||
      call.tool.name === "read_site_stats" ||
      call.tool.name === "verify_payment" ||
      call.tool.name === "verify_booking" ||
      call.tool.name === "list_workers" ||
      call.tool.name === "read_conversation_history" ||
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
