import { BOT_READ_ATTACHMENT_TOOL } from "@canopy/domain";
import {
  CODEX_VOICE_CAPABILITY,
  BOT_CONVERSATION_RECOVERY_CAPABILITY,
  BOT_OPERATION_RECOVERY_CAPABILITY,
  BOT_ROOMS_CAPABILITY,
  BOT_ROOM_MEMBERS_CAPABILITY,
  BOT_ROOM_REPLIES_CAPABILITY,
  BOT_VAULT_RESUME_CAPABILITY,
} from "@canopy/domain/release/protocol";
import { withoutOperationHistory } from "@canopy/domain/bot-operation-history";
import type { Command } from "@canopy/contracts";
import type { OutboundKind } from "../memory/habit-context-dispatch.ts";
import type { WorkerConnection } from "../worker-link/index.ts";
import type { GatewayCore } from "./core.ts";
import { coreState } from "./core-context.ts";
import { refuseRoomWorker } from "../bot-rooms/harness-command.ts";
import { BotStore } from "../bots/store.ts";

export function compatibleWorkerKind(kind: OutboundKind, capabilities: readonly string[]): OutboundKind {
  // Older outbox entries carry the message's speed. Steering inherits the active turn's settings.
  if (kind.case === "steerTurn" && kind.value.serviceTier)
    return { case: kind.case, value: { ...kind.value, serviceTier: "" } };

  // Older workers cannot invalidate their native session after reading scoped history.
  if (kind.case === "runBotTurn") {
    if (kind.value.room) return kind;
    const history = capabilities.includes(BOT_CONVERSATION_RECOVERY_CAPABILITY);
    const operations = capabilities.includes(BOT_OPERATION_RECOVERY_CAPABILITY);

    if (history && operations) return kind;
    const session = kind.value.sharedSession;

    return {
      case: kind.case,
      value: {
        ...kind.value,
        ...(!operations &&
          session && {
            sharedSession: {
              ...session,
              configurationKey: session.configurationKey + "/without-operation-recovery",
              continuityKey: session.continuityKey && session.continuityKey + "/without-operation-recovery",
            },
          }),
        ...(kind.value.configurationKey.includes("/operations/") &&
          !operations && { historyJson: withoutOperationHistory(kind.value.historyJson) }),
        tools: kind.value.tools.filter(
          ({ name }) =>
            (history || (name !== BOT_READ_ATTACHMENT_TOOL && name !== "read_conversation_history")) &&
            (operations || name !== "read_bot_operation"),
        ),
      },
    };
  }

  return kind;
}

function botCommandSupported(command: Command, capabilities: readonly string[]): boolean {
  if (command.kind.case !== "runBotTurn") return true;
  const input = command.kind.value;

  if (input.sharedSession?.withheldTools.length && !capabilities.includes(BOT_VAULT_RESUME_CAPABILITY)) return false;

  if (input.voiceSessionId && !capabilities.includes(CODEX_VOICE_CAPABILITY)) return false;

  if (input.room && !capabilities.includes(BOT_ROOMS_CAPABILITY)) return false;

  if (
    input.room &&
    input.tools.some((tool) => tool.name === "add_group_members") &&
    !capabilities.includes(BOT_ROOM_MEMBERS_CAPABILITY)
  )
    return false;

  if (
    input.room &&
    input.tools.some((tool) => tool.name === "request_room_reply") &&
    !capabilities.includes(BOT_ROOM_REPLIES_CAPABILITY)
  )
    return false;

  if (!capabilities.includes("bot_harness_v1")) return false;

  if (input.conversationId && !capabilities.includes("bot_conversations_v1")) return false;
  const attachments = [...input.attachments, ...input.historyAttachments];

  return (
    !attachments.length ||
    capabilities.includes(attachments.some((a) => a.kind !== "image") ? "bot_files_v1" : "bot_images_v1")
  );
}

export async function refuseUnsupportedBot(hostContext: GatewayCore, connection: WorkerConnection, command: Command) {
  if (botCommandSupported(command, connection.hello.capabilities)) return false;
  const epoch = connection.registrationEpoch;

  if (command.kind.case === "runBotTurn" && epoch !== undefined) {
    const refusal = command.kind.value.room
      ? refuseRoomWorker(command.commandId, connection.workerId, epoch)
      : BotStore.use((s) => s.refuseBotCommand(command.commandId, connection.workerId, epoch));

    await hostContext[coreState].actions.run(refusal);
  }

  return true;
}
