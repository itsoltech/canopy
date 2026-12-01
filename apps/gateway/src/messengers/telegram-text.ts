import { Option, Schema } from "effect";
import { MessengerError } from "./messenger-error.ts";
import type { MessengerTransport } from "./provider.ts";
import { telegramError, telegramRequest } from "./telegram-http.ts";
import type { MessengerCredentials, OutboundMessage } from "./types.ts";

export const TELEGRAM_SUBSCRIPTION_POST_TOOL = "post_telegram_message";
export const MAX_TELEGRAM_TEXT_LENGTH = 4096;

const MessageId = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 2_147_483_647 }));
const SentMessage = Schema.Struct({ message_id: MessageId, chat: Schema.Struct({ id: Schema.Int }) });

export const validTelegramMessageId = (id: string) => /^[1-9]\d{0,9}$/.test(id) && Schema.is(MessageId)(Number(id));

/** Issue one write and require Telegram to identify the accepted message in the requested chat. */
export async function sendTelegramText(
  credentials: MessengerCredentials,
  message: OutboundMessage,
  body: { text: string; parse_mode?: "HTML" },
  signal: AbortSignal,
  transport: MessengerTransport | undefined,
  allowWithoutReply: boolean,
) {
  const sent = await telegramRequest(
    "sendMessage",
    credentials.botToken,
    {
      ...body,
      chat_id: message.channelId,
      link_preview_options: { is_disabled: true },
      ...(message.threadId && {
        reply_parameters: {
          message_id: Number(message.threadId),
          ...(allowWithoutReply && { allow_sending_without_reply: true }),
        },
      }),
    },
    signal,
    transport,
    { write: true },
  );

  const confirmed = Option.getOrUndefined(Schema.decodeUnknownOption(SentMessage)(sent));

  if (!confirmed || String(confirmed.chat.id) !== message.channelId)
    throw telegramError("unknown_write", "invalid_send_response");

  return String(confirmed.message_id);
}

/** The owner approves this exact text and reply target. A direct post is always a single plain-text write. */
export async function sendDirectTelegramPost(
  credentials: MessengerCredentials,
  message: OutboundMessage,
  signal: AbortSignal,
  transport?: MessengerTransport,
) {
  try {
    const messageId = await sendTelegramText(credentials, message, { text: message.text }, signal, transport, false);

    return {
      confirmation: `Posted to Telegram. Message ${messageId} in chat ${message.channelId}.`,
      channel_id: message.channelId,
      message_id: messageId,
    };
  } catch (error) {
    if (!(error instanceof MessengerError) || error.kind === "unknown_write") throw error;

    if (error.code === "rate_limited" && error.retryAfterMs)
      return {
        error: `Telegram rate-limited the request. The message was not sent. Wait ${Math.ceil(error.retryAfterMs / 1000)} seconds before sending again.`,
      };

    return { error: "Telegram refused the message. Check the chat, reply target and bot’s access." };
  }
}
