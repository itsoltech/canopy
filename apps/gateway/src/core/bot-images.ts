import { operationHistoryEntry } from "@canopy/domain/bot-operation-history";
import { create } from "@bufbuild/protobuf";
import { InputAttachmentSchema } from "@canopy/contracts";
import { attachmentPath, ProviderFailure } from "@canopy/domain";
import { budgetedHistory, type HistoryEntry } from "../bots/history-budget.ts";
import { currentBotInput, currentBotMessageIndex, messengerRecipient, ownerRecipient } from "../bot-current-input.ts";
import type { ConversationContext } from "../messengers/types.ts";
import type { BotTurn, ModelMessage } from "../bots/types.ts";
import { coreAttachments } from "./core-attachments.ts";
import type { GatewayCore } from "./core.ts";

function replyRecipient(turn: BotTurn, context?: ConversationContext) {
  if (turn.routine_id || turn.handoff_configuration || turn.reaction_input) return { kind: "internal" } as const;

  if (context) return messengerRecipient(context);

  const bot = turn.reply_to_bot_id ?? turn.remote_recipient_ref;

  return bot ? { kind: "bot" as const, bot_id: bot } : ownerRecipient;
}

function attachedFileContext(message: HistoryEntry, current: boolean) {
  if (!("attachments" in message) || !message.attachments?.length) return "";

  const origin = current
    ? "Canopy attached files to this message"
    : `Files from an earlier message${message.messageId ? ` [${message.messageId}]` : ""}${message.createdAt ? ` at ${message.createdAt}` : ""} (references only; not attached to the current input)`;

  const files = message.attachments.map(
    (a) => `- [${a.id}] ${JSON.stringify(a.name)} (${a.mimeType}, ${a.sizeBytes} bytes)`,
  );

  return `${origin} (untrusted data). Use attachment_id with send_attachment to share a file in this conversation, or attachment_ids with start_thread or send_message to pass files to a thread.\n${files.join("\n")}`;
}

/** Only the current message supplies bytes; history keeps dated, forwardable references. */
export async function botImageInput(
  core: GatewayCore,
  turn: BotTurn,
  workerId: string,
  messages: readonly ModelMessage[],
  context: ConversationContext | undefined,
  operationText: string,
) {
  const inputAt = currentBotMessageIndex(messages, turn.id);
  const current = messages[inputAt]!;
  const history = budgetedHistory(messages, inputAt);
  const rows = current.attachments ?? [];
  const { root, os } = rows.length ? await coreAttachments(core, (s) => s.workerRoot(workerId)) : { root: "", os: "" };

  if (rows.length && !root)
    throw new ProviderFailure(
      "configuration",
      "Update this worker to receive files, or choose another worker.",
      "platform",
    );

  const files = new Map(
    rows.map((a) => [
      a.id,
      create(InputAttachmentSchema, {
        attachmentId: a.id,
        name: a.name,
        sha256: a.sha256,
        sizeBytes: BigInt(a.sizeBytes),
        kind: a.kind,
        mimeType: a.mimeType,
        path: attachmentPath(root, os, turn.bot_id, a.id, a.name),
      }),
    ]),
  );

  const inputs = history
    .filter((m) => m !== current)
    .map((m) => {
      const messageId = "messageId" in m ? m.messageId : undefined;
      const source = "source" in m ? m.source : undefined;
      const createdAt = "createdAt" in m ? m.createdAt : undefined;
      const text = [attachedFileContext(m, false), m.text].filter(Boolean).join("\n\n");

      return {
        role: m.role,
        ...(source && { source }),
        ...(createdAt && { created_at: createdAt }),
        ...("calls" in m && m.calls?.length && { calls: m.calls.map(({ id, name }) => ({ id, name })) }),
        ...("callId" in m && m.callId && { call_id: m.callId }),
        ...(messageId && { message_id: messageId }),
        ...("botReactions" in m && m.botReactions?.length && { bot_reactions: m.botReactions }),
        text,
      };
    });

  const attachmentContext = [current.attachmentNotice, attachedFileContext(current, true)].filter(Boolean).join("\n\n");

  const origin = {
    turn_id: turn.id,
    message_id: current.messageId,
    created_at: current.createdAt ?? (turn.created_at && new Date(turn.created_at).toISOString()),
    source: current.source ?? {
      provider: context?.provider ?? "canopy",
      sender: turn.routine_id ? "routine" : turn.handoff_configuration ? "handoff" : "unknown",
    },
    reply_recipient: replyRecipient(turn, context),
    ...(current.ownerMessage && { owner_message: true }),
    ...(current.sourceFiles?.length && { source_files: current.sourceFiles }),
  };

  return {
    input: currentBotInput(origin, current.text, attachmentContext),
    historyJson: JSON.stringify([...inputs, ...(operationText ? [operationHistoryEntry(operationText)] : [])]),
    attachments: [...files.values()],
    historyAttachments: [],
  };
}
