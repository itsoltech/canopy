import { Option, Schema } from "effect";
import { DiscordChannels, DiscordUser, discordFileReference } from "./discord-events.ts";
import { discordGateway, type DiscordState } from "./discord-gateway.ts";
import { discordMessageTarget, sendDiscordPart } from "./discord-text.ts";
import { discordError, discordRequest } from "./discord-http.ts";
import { discordMessages, downloadDiscordFile } from "./discord-files.ts";
import { runWithReconnect, sendInOrder, type MessengerAdapter, type MessengerTransport } from "./provider.ts";
import type { MessengerCredentials } from "./types.ts";

const partLength = 1900;

/** Discord's upload limit for bots in servers without boosts, per message. */
const maxFileBytes = 10 * 1024 ** 2;
const snowflake = /^\d{17,20}$/;

const GatewayBot = Schema.Struct({ url: Schema.String.check(Schema.isPattern(/^wss:\/\/[^\s/]+$/)) });

async function botUser(
  credentials: MessengerCredentials,
  signal: AbortSignal | undefined,
  transport?: MessengerTransport,
) {
  const user = Option.getOrUndefined(
    Schema.decodeUnknownOption(DiscordUser)(await discordRequest("users/@me", credentials.botToken, signal, transport)),
  );

  if (!user?.bot) throw discordError("configuration", "bot_identity_missing");

  return user.id;
}

async function gatewayUrl(credentials: MessengerCredentials, signal: AbortSignal, transport?: MessengerTransport) {
  const gateway = Option.getOrUndefined(
    Schema.decodeUnknownOption(GatewayBot)(
      await discordRequest("gateway/bot", credentials.botToken, signal, transport),
    ),
  );

  if (!gateway) throw discordError("retryable", "invalid_gateway_url");

  return gateway.url;
}

export const discordAdapter: MessengerAdapter = {
  provider: "discord",
  channelId: snowflake,
  userId: snowflake,
  channelContext: false,
  maxFileBytes,
  fileReference: discordFileReference,
  download: (_credentials, url, maxBytes, signal, transport) => downloadDiscordFile(url, maxBytes, signal, transport),
  async validate(credentials, signal, transport) {
    const id = await botUser(credentials, signal, transport);
    const timeout = AbortSignal.timeout(20_000);
    const probeSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;

    // Connecting once verifies that the privileged Message Content intent is enabled for the bot.
    await discordGateway({
      accountId: "",
      credentials,
      botUserId: id,
      url: await gatewayUrl(credentials, probeSignal, transport),
      channels: new DiscordChannels(),
      state: {},
      signal: probeSignal,
      probe: true,
      onEvent: async () => {},
      ...(transport && { transport }),
    });
    probeSignal.throwIfAborted();

    return { externalId: `discord:${id}`, botUserId: id };
  },
  run(options, signal) {
    const channels = new DiscordChannels();
    const state: DiscordState = {};

    return runWithReconnect(signal, {
      onStatus: options.onStatus,
      transport: options.transport,
      connect: async () => {
        if ((await botUser(options.credentials, signal, options.transport)) !== options.botUserId)
          throw discordError("configuration", "bot_identity_mismatch");
        const url = state.session ? "" : await gatewayUrl(options.credentials, signal, options.transport);
        await discordGateway({ ...options, url, channels, state, signal });
      },
    });
  },
  async send(credentials, message, signal, transport) {
    const { channel, reply } = discordMessageTarget(message);

    if (!snowflake.test(message.channelId) || !snowflake.test(channel) || (reply && !snowflake.test(reply)))
      throw discordError("configuration", "invalid_message_target");
    const messages = discordMessages(message, partLength, maxFileBytes);

    if (!messages.length) throw discordError("configuration", "message_size_limit");

    const messageId = await sendInOrder(
      messages.map(
        (entry, index) => () =>
          sendDiscordPart(
            credentials,
            entry,
            { channel, reply, requireReply: false },
            message.id,
            index,
            signal,
            transport,
          ),
      ),
      () => discordError("unknown_write", "partial_send"),
    );

    return { channelId: message.channelId, messageId };
  },
};
