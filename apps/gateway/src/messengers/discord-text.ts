import { createHash } from "node:crypto";
import { Option, Schema } from "effect";
import type { DirectMessageEdit } from "./direct-message-edit.ts";
import {
  discordForm,
  DISCORD_FILES_PER_MESSAGE,
  MAX_DISCORD_FILE_BYTES,
  type DiscordMessage,
} from "./discord-files.ts";
import { discordRequest, discordError } from "./discord-http.ts";
import { MessengerError } from "./messenger-error.ts";
import type { MessengerTransport } from "./provider.ts";
import type { MessengerCredentials, OutboundMessage } from "./types.ts";

export const DISCORD_SUBSCRIPTION_POST_TOOL = "post_discord_message";
export const MAX_DISCORD_TEXT_LENGTH = 2000;
export const validDiscordSnowflake = (id: string) => /^[1-9]\d{16,19}$/.test(id) && BigInt(id) <= 18446744073709551615n;

const SentMessage = Schema.Struct({
  id: Schema.String,
  channel_id: Schema.String,
  attachments: Schema.optional(
    Schema.Array(Schema.Struct({ id: Schema.String.check(Schema.makeFilter(validDiscordSnowflake)) })),
  ),
});

export async function editDiscordText(
  credentials: MessengerCredentials,
  { channelId, messageId, text }: DirectMessageEdit,
  signal: AbortSignal,
  transport?: MessengerTransport,
) {
  if (!validDiscordSnowflake(channelId) || !validDiscordSnowflake(messageId))
    throw discordError("configuration", "invalid_message_target");

  const response = await discordRequest(
    `channels/${channelId}/messages/${messageId}`,
    credentials.botToken,
    signal,
    transport,
    {
      method: "PATCH",
      write: true,
      body: { content: text, allowed_mentions: { parse: [] } },
    },
  );

  const edited = Option.getOrUndefined(Schema.decodeUnknownOption(SentMessage)(response));

  if (!edited || edited.channel_id !== channelId || edited.id !== messageId)
    throw discordError("unknown_write", "invalid_edit_response");
}

/** Discord identifies a native thread as a child channel and an ordinary reply by its message ID. */
export function discordMessageTarget(message: Pick<OutboundMessage, "channelId" | "threadId">) {
  const thread = message.threadId.startsWith("thread:") ? message.threadId.slice("thread:".length) : "";

  return { channel: thread || message.channelId, reply: thread ? "" : message.threadId };
}

export async function sendDiscordPart(
  credentials: MessengerCredentials,
  message: DiscordMessage,
  target: { channel: string; reply: string; requireReply: boolean },
  id: string,
  part: number,
  signal: AbortSignal | undefined,
  transport?: MessengerTransport,
) {
  // Discord enforces a stable per-call nonce for recent messages.
  const nonce = createHash("sha256").update(`canopy:discord:${id}:${part}`).digest("hex").slice(0, 25);

  const fields = {
    ...(message.content && { content: message.content }),
    nonce,
    enforce_nonce: true,
    allowed_mentions: { parse: ["users"], replied_user: true },
    ...(target.reply &&
      part === 0 && { message_reference: { message_id: target.reply, fail_if_not_exists: target.requireReply } }),
  };

  const sent = Option.getOrUndefined(
    Schema.decodeUnknownOption(SentMessage)(
      await discordRequest(`channels/${target.channel}/messages`, credentials.botToken, signal, transport, {
        method: "POST",
        write: true,
        body: message.files.length ? discordForm(fields, message.files) : fields,
      }),
    ),
  );

  if (!sent || sent.channel_id !== target.channel || !validDiscordSnowflake(sent.id))
    throw discordError("unknown_write", "invalid_send_response");

  if (
    message.files.length &&
    (sent.attachments?.length !== message.files.length ||
      new Set(sent.attachments.map((file) => file.id)).size !== message.files.length)
  )
    throw discordError("unknown_write", "invalid_send_response");

  return sent.id;
}

export async function sendDirectDiscordPost(
  credentials: MessengerCredentials,
  message: OutboundMessage,
  signal: AbortSignal,
  transport?: MessengerTransport,
) {
  try {
    const files = message.files ?? [];

    if (
      files.length > DISCORD_FILES_PER_MESSAGE ||
      files.reduce((sum, file) => sum + file.data.byteLength, 0) > MAX_DISCORD_FILE_BYTES
    )
      return { error: "Discord accepts up to 10 files and 10 MiB in a single message." };

    const messageId = await sendDiscordPart(
      credentials,
      { content: message.text, files },
      {
        channel: message.channelId,
        reply: message.threadId,
        requireReply: true,
      },
      message.id,
      0,
      signal,
      transport,
    );

    return {
      confirmation: `Posted to Discord. Message ${messageId} in channel ${message.channelId}.`,
      channel_id: message.channelId,
      message_id: messageId,
    };
  } catch (error) {
    if (!(error instanceof MessengerError) || error.kind === "unknown_write") throw error;

    if (error.code === "rate_limited" && error.retryAfterMs)
      return {
        error: `Discord rate-limited the request. The message was not sent. Wait ${Math.ceil(error.retryAfterMs / 1000)} seconds before sending again.`,
      };

    return { error: "Discord refused the message. Check the channel, reply target and bot’s access." };
  }
}
