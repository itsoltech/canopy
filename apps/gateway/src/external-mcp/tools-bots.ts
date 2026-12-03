import { bots, ui } from "@canopy/contracts";
import { Schema } from "effect";
import {
  clientRequestId,
  identifier,
  idempotentWrite,
  listPage,
  messagePreview,
  optional,
  pageFields,
  positiveInt,
  prompt,
  protoFields,
  read,
  snapshotTool,
  success,
  unaryTool,
} from "./tools-definition.ts";

const method = ui.GatewayService.method;
const byBot = Schema.Struct({ botId: identifier });

function botView(bot: bots.Bot) {
  const config = bot.configuration;

  const lastMessage =
    bot.lastMessage && bot.lastMessage.kind === "message" && !bot.lastMessage.failed
      ? protoFields(bots.BotMessageSchema, bot.lastMessage, ["id", "createdAt"])
      : undefined;

  return {
    ...protoFields(bots.BotSchema, bot, ["id", "nodeId", "createdAt", "updatedAt"]),
    archived: bot.archived,
    ...(bot.executing !== undefined && { executing: bot.executing }),
    ...(config &&
      protoFields(bots.BotConfigurationSchema, config, ["name", "provider", "providerInstance", "model", "workerId"])),
    ...(lastMessage && { lastMessage }),
  };
}

function oneBot(result: bots.GetBotResponse) {
  return { bot: result.bot ? botView(result.bot) : null };
}

const cursor = Schema.String.check(Schema.isPattern(/^[1-9][0-9]{0,19}$/)).annotate({
  description: "Use the nextBeforeSeq returned by the previous page.",
});

export const botTools = [
  unaryTool(
    "list_bots",
    "List bots and their current execution state. Set includeArchived to include archived bots.",
    method.listBots,
    Schema.Struct({ includeArchived: optional(Schema.Boolean), ...pageFields }),
    (result, args) => listPage("bots", result.bots, args, botView),
    read,
    ({ includeArchived }) => ({ ...(includeArchived && { includeArchived }) }),
  ),
  unaryTool("get_bot", "Get a bot's identity, provider and current state.", method.getBot, byBot, oneBot, read),
  snapshotTool(
    "read_bot_history",
    "Read a page of a bot's conversation. Use nextBeforeSeq to read older messages. Long messages are marked as truncated.",
    method.watchBotConversation,
    Schema.Struct({ botId: identifier, pageSize: optional(positiveInt(20)), beforeSeq: optional(cursor) }),
    (args) => ({ ...args, pageSize: args.pageSize ?? 10 }),
    (snapshot) =>
      snapshot.bot
        ? {
            bot: botView(snapshot.bot),
            messages: snapshot.messages
              .filter((message) => message.kind === "message" && !message.failed)
              .map((message) => ({
                ...protoFields(bots.BotMessageSchema, message, ["id", "seq", "senderId", "exchangeId", "createdAt"]),
                ...messagePreview(message.text),
              })),
            historyReset: snapshot.historyReset,
            nextBeforeSeq: snapshot.historyHasMore ? snapshot.historyBeforeSeq.toString() : null,
          }
        : undefined,
  ),
  unaryTool(
    "send_bot_message",
    "Send a message to a bot's Canopy conversation and return the admitted turn ID.",
    method.sendBotMessage,
    Schema.Struct({ botId: identifier, text: prompt, clientRequestId }),
    (result) => ({ turnId: result.turnId }),
    idempotentWrite,
  ),
  unaryTool("interrupt_bot", "Request that Canopy stop a bot's active turn.", method.interruptBot, byBot, success, {
    destructiveHint: true,
  }),
  unaryTool("archive_bot", "Archive a bot.", method.archiveBot, byBot, oneBot, {
    destructiveHint: true,
    idempotentHint: true,
  }),
  unaryTool(
    "unarchive_bot",
    "Restore an archived bot to the active list.",
    method.unarchiveBot,
    byBot,
    oneBot,
    idempotentWrite,
  ),
];
