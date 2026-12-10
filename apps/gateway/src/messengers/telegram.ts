import { Option, Schema } from "effect";
import { MessengerError } from "./messenger-error.ts";
import {
  runWithReconnect,
  sendInOrder,
  splitMessage,
  type MessengerAdapter,
  type MessengerRunOptions,
} from "./provider.ts";
import { downloadTelegramFile, sendTelegramFiles } from "./telegram-files.ts";
import {
  TelegramBot,
  TelegramUpdates,
  telegramEvent,
  telegramFileReference,
  type TelegramIdentity,
} from "./telegram-events.ts";
import { formatTelegramMessage } from "./telegram-format.ts";
import { telegramError, telegramRequest } from "./telegram-http.ts";
import { sendTelegramText } from "./telegram-text.ts";
import type { MessengerCredentials, OutboundMessage } from "./types.ts";

/** Telegram's limit is 4096 characters after entity parsing; Markdown parts stay well below it. */
const partLength = 3500;
const pollSeconds = 25;

const WebhookInfo = Schema.Struct({ url: Schema.String });

async function telegramIdentity(
  credentials: MessengerCredentials,
  signal: AbortSignal | undefined,
  transport: MessengerRunOptions["transport"],
): Promise<TelegramIdentity> {
  const bot = Option.getOrUndefined(
    Schema.decodeUnknownOption(TelegramBot)(
      await telegramRequest("getMe", credentials.botToken, {}, signal, transport),
    ),
  );

  if (!bot?.is_bot) throw telegramError("configuration", "bot_identity_missing");

  return { id: bot.id, username: bot.username };
}

/** Polls getUpdates and advances the offset only after the gateway durably accepted each update. */
async function poll(options: MessengerRunOptions, bot: TelegramIdentity, signal: AbortSignal) {
  let offset: number | undefined;
  let connected = false;

  for (;;) {
    const result = await telegramRequest(
      "getUpdates",
      options.credentials.botToken,
      {
        ...(offset !== undefined && { offset }),
        timeout: pollSeconds,
        allowed_updates: ["message", "edited_message", "channel_post", "edited_channel_post"],
      },
      signal,
      options.transport,
      { timeoutMs: (pollSeconds + 15) * 1000 },
    );

    if (!connected) {
      connected = true;
      await options.onStatus?.("connected");
    }

    const updates = Option.getOrElse(Schema.decodeUnknownOption(TelegramUpdates)(result), () => []);

    for (const update of updates) {
      const event = telegramEvent(update, options.accountId, bot);

      if ("ignored" in event) options.log?.(`update ignored reason=${event.ignored}`);
      else await options.onEvent(event);
      const id = Option.getOrUndefined(Schema.decodeUnknownOption(Schema.Struct({ update_id: Schema.Number }))(update));

      if (id) offset = id.update_id + 1;
    }
  }
}

async function sendPart(
  credentials: MessengerCredentials,
  message: OutboundMessage,
  text: string,
  signal: AbortSignal,
  transport: MessengerRunOptions["transport"],
) {
  try {
    return await sendTelegramText(
      credentials,
      message,
      { text: formatTelegramMessage(text), parse_mode: "HTML" },
      signal,
      transport,
      true,
    );
  } catch (error) {
    // Telegram refused the formatted message, so it was not sent and plain text cannot duplicate it.
    if (!(error instanceof MessengerError) || error.code !== "entities") throw error;

    return sendTelegramText(credentials, message, { text }, signal, transport, true);
  }
}

export const telegramAdapter: MessengerAdapter = {
  provider: "telegram",
  // Group and channel IDs are negative. Private chats are selected as direct messages.
  channelId: /^-\d{1,20}$/,
  userId: /^-?[1-9]\d{0,19}$/,
  channelContext: false,
  maxFileBytes: 50 * 1024 ** 2,
  fileReference: telegramFileReference,
  download: (credentials, reference, maxBytes, signal, transport) =>
    downloadTelegramFile(credentials, reference, maxBytes, signal, transport),
  async validate(credentials, signal, transport) {
    const bot = await telegramIdentity(credentials, signal, transport);

    const webhook = Option.getOrUndefined(
      Schema.decodeUnknownOption(WebhookInfo)(
        await telegramRequest("getWebhookInfo", credentials.botToken, {}, signal, transport),
      ),
    );

    // getUpdates is unavailable while a webhook is set; removing someone else's webhook is not ours to do.
    if (webhook?.url) throw telegramError("configuration", "webhook_active");

    return { externalId: `telegram:${bot.id}`, botUserId: String(bot.id) };
  },
  run: (options, signal) =>
    runWithReconnect(signal, {
      onStatus: options.onStatus,
      transport: options.transport,
      connect: async () => {
        const bot = await telegramIdentity(options.credentials, signal, options.transport);

        if (String(bot.id) !== options.botUserId) throw telegramError("configuration", "bot_identity_mismatch");
        await poll(options, bot, signal);
      },
    }),
  async send(credentials, message, signal, transport) {
    const parts = splitMessage(message.text, partLength);
    const files = message.files ?? [];

    if (
      (!parts.length && !files.length) ||
      !/^-?\d{1,20}$/.test(message.channelId) ||
      (message.threadId && !/^\d{1,20}$/.test(message.threadId))
    )
      throw telegramError("configuration", "invalid_message_target");

    const messageId = await sendInOrder(
      [
        ...parts.map((part) => () => sendPart(credentials, message, part, signal, transport)),
        ...files.map(
          (file) => () =>
            sendTelegramFiles(credentials, { ...message, text: "", files: [file] }, signal, transport, true),
        ),
      ],
      () => telegramError("unknown_write", "partial_send"),
    );

    return { channelId: message.channelId, messageId };
  },
};
