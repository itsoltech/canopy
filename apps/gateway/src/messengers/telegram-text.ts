import type { DirectMessageEdit } from "./direct-message-edit.ts";
import { MessengerError } from "./messenger-error.ts";
import type { MessengerTransport } from "./provider.ts";
import { sendTelegramFiles } from "./telegram-files.ts";
import {
  confirmedTelegramMessageId,
  telegramError,
  telegramReplyParameters,
  telegramRequest,
  validTelegramMessageId,
} from "./telegram-http.ts";
import type { MessengerCredentials, OutboundMessage } from "./types.ts";

export { validTelegramMessageId };

export const TELEGRAM_SUBSCRIPTION_POST_TOOL = "post_telegram_message";
export const MAX_TELEGRAM_TEXT_LENGTH = 4096;

export const MAX_TELEGRAM_CAPTION_LENGTH = 1024;

export async function editTelegramText(
  credentials: MessengerCredentials,
  { channelId, messageId, text }: DirectMessageEdit,
  signal: AbortSignal,
  transport?: MessengerTransport,
) {
  if (
    !/^-?[1-9]\d{0,15}$/.test(channelId) ||
    !Number.isSafeInteger(Number(channelId)) ||
    !validTelegramMessageId(messageId)
  )
    throw telegramError("configuration", "invalid_message_target");

  const edited = await telegramRequest(
    "editMessageText",
    credentials.botToken,
    {
      chat_id: channelId,
      message_id: Number(messageId),
      text,
      link_preview_options: { is_disabled: true },
    },
    signal,
    transport,
    { write: true },
  );

  if (confirmedTelegramMessageId(edited, channelId) !== messageId)
    throw telegramError("unknown_write", "invalid_edit_response");
}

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
      ...(message.threadId && { reply_parameters: telegramReplyParameters(message.threadId, allowWithoutReply) }),
    },
    signal,
    transport,
    { write: true },
  );

  return confirmedTelegramMessageId(sent, message.channelId);
}

/** Publish the approved text and files together, always requiring the specified reply target. */
export async function sendDirectTelegramPost(
  credentials: MessengerCredentials,
  message: OutboundMessage,
  signal: AbortSignal,
  transport?: MessengerTransport,
) {
  try {
    if (message.files?.length && Array.from(message.text).length > MAX_TELEGRAM_CAPTION_LENGTH)
      return { error: `Enter a Telegram caption of up to ${MAX_TELEGRAM_CAPTION_LENGTH} characters.` };

    const messageId = message.files?.length
      ? await sendTelegramFiles(credentials, message, signal, transport, false)
      : await sendTelegramText(credentials, message, { text: message.text }, signal, transport, false);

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
