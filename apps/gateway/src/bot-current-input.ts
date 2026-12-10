import type { ConversationContext } from "./messengers/types.ts";
import type { ModelMessage } from "./bots/types.ts";

export function currentBotMessageIndex(messages: readonly ModelMessage[], turnId: string) {
  const index = messages.findLastIndex((m) => m.role === "user" && m.turnId === turnId);

  if (index < 0) throw new Error("Bot conversation input is unavailable");

  return index;
}

type ReplyRecipient =
  | { kind: "internal" }
  | { kind: "bot"; bot_id: string }
  | { kind: "owner"; provider: "canopy" }
  | { kind: "conversation"; provider: string; account_id: string; channel_id: string; thread_id: string };

export const ownerRecipient = { kind: "owner", provider: "canopy" } as const;

export function messengerRecipient(
  context: Pick<ConversationContext, "provider" | "delivery" | "accountId" | "channelId" | "threadId">,
): ReplyRecipient {
  return context.delivery === "notify"
    ? ownerRecipient
    : {
        kind: "conversation",
        provider: context.provider,
        account_id: context.accountId,
        channel_id: context.channelId,
        thread_id: context.threadId,
      };
}

/** Keep gateway provenance outside the message. Messenger batches carry each author's own ID and timestamp. */
export function currentBotInput(
  metadata: {
    turn_id: string;
    source: NonNullable<ModelMessage["source"]>;
    created_at?: string | undefined;
    reply_recipient: ReplyRecipient;
    message_id?: string | undefined;
    owner_message?: boolean;
    source_files?: ModelMessage["sourceFiles"];
  },
  text: string,
  attachmentContext = "",
) {
  return [`Canopy turn metadata:\n${JSON.stringify(metadata)}`, attachmentContext, `Message:\n${text}`]
    .filter(Boolean)
    .join("\n\n");
}
