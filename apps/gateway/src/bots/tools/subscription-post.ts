import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import {
  MAX_DIRECT_SLACK_POST_LENGTH,
  sendDirectSlackPost,
  SLACK_SUBSCRIPTION_POST_TOOL,
} from "../../messengers/direct-slack-post.ts";
import {
  DISCORD_SUBSCRIPTION_POST_TOOL,
  MAX_DISCORD_TEXT_LENGTH,
  sendDirectDiscordPost,
  validDiscordSnowflake,
} from "../../messengers/discord-text.ts";
import { lockChannelAccount } from "../../messengers/conversation-access.ts";
import { slackChannelId, slackTimestamp } from "../../messengers/slack-events.ts";
import { messengerLabel, type MessengerProvider } from "../../messengers/provider.ts";
import {
  MAX_TELEGRAM_TEXT_LENGTH,
  sendDirectTelegramPost,
  TELEGRAM_SUBSCRIPTION_POST_TOOL,
  validTelegramMessageId,
} from "../../messengers/telegram-text.ts";
import { MessengerStore } from "../../messengers/store.ts";
import { isUuid } from "../../store/agent-bus-queries.ts";
import { Invalid } from "../../store/errors.ts";
import { BotStore } from "../store.ts";
import { define, object, str, type ToolContext, type ToolResult } from "./shared.ts";

const posts = {
  slack: {
    name: SLACK_SUBSCRIPTION_POST_TOOL,
    channel: (id: string) => slackChannelId.test(id),
    reply: (id: string) => slackTimestamp.test(id),
    replyHint: "For a thread reply, pass the first message's Slack timestamp as reply_to.",
    limit: MAX_DIRECT_SLACK_POST_LENGTH,
    length: (message: string) => message.length,
    send: sendDirectSlackPost,
  },
  telegram: {
    name: TELEGRAM_SUBSCRIPTION_POST_TOOL,
    channel: (id: string) => /^-?[1-9]\d{0,15}$/.test(id) && Number.isSafeInteger(Number(id)),
    reply: validTelegramMessageId,
    replyHint: "For a reply, pass the Telegram message ID in this chat as reply_to.",
    limit: MAX_TELEGRAM_TEXT_LENGTH,
    length: (message: string) => Array.from(message).length,
    send: sendDirectTelegramPost,
  },
  discord: {
    name: DISCORD_SUBSCRIPTION_POST_TOOL,
    channel: validDiscordSnowflake,
    reply: validDiscordSnowflake,
    replyHint: "For a reply, pass the Discord message ID in this channel as reply_to.",
    limit: MAX_DISCORD_TEXT_LENGTH,
    length: (message: string) => message.length,
    send: sendDirectDiscordPost,
  },
};

function postMessage(c: ToolContext, provider: MessengerProvider) {
  const accountId = c.optional("account_id");
  const channelId = c.optional("channel");
  const threadId = c.optional("reply_to");
  const text = c.optional("message");
  const spec = posts[provider];
  const label = messengerLabel(provider);

  if (!isUuid(accountId) || !spec.channel(channelId))
    throw new Invalid(`Choose an account and channel from your ${label} subscriptions.`);

  if (c.args["reply_to"] !== undefined && !spec.reply(threadId)) throw new Invalid(spec.replyHint);

  if (!text.trim() || spec.length(text) > spec.limit)
    throw new Invalid(`Enter a ${label} message of up to ${spec.limit} characters.`);

  return { id: c.call.id, accountId, channelId, threadId, text };
}

async function sendPost(c: ToolContext, provider: MessengerProvider) {
  const message = postMessage(c, provider);
  const label = messengerLabel(provider);
  const { send } = posts[provider];
  const { userId, runtime, messengerTransport } = c.options;
  const { accountId, channelId } = message;
  const revision = await c.core.messengers.run((s) => s.postRevision(userId, c.turn, accountId, channelId, provider));
  const credentials = await c.core.messengers.run((s) => s.credentials(userId, accountId, messengerTransport));

  // Commit before contacting the provider. Recovery treats a running call as an uncertain write.
  await c.core.bots.run((s) => s.remoteStarted(c.turn, c.call));

  let completion: Promise<ToolResult> | undefined;

  try {
    await runtime.runPromise(
      SqlClient.SqlClient.use((sql) =>
        sql.withTransaction(
          Effect.gen(function* () {
            const bots = yield* BotStore;
            const messengers = yield* MessengerStore;
            const turn = yield* bots.fenced(c.turn);

            // Serialize final authorization with edits to either source or destination.
            if (turn.conversation_id) yield* lockChannelAccount(sql, turn.conversation_id);
            yield* sql`SELECT id FROM messenger_accounts WHERE id=${accountId}::uuid
            AND owner_user_id=${userId}::uuid FOR SHARE`;
            const current = yield* messengers.postRevision(userId, turn, accountId, channelId, provider);

            if (current !== revision)
              return yield* Effect.fail(new Invalid(`The ${label} account changed. Try again.`));

            const approved =
              yield* sql`SELECT a.id FROM bot_approvals a JOIN bot_tool_calls t ON t.id=a.id AND t.turn_id=a.turn_id
            WHERE a.id=${c.call.id}::uuid AND a.turn_id=${c.turn.id}::uuid AND a.bot_id=${c.turn.bot_id}::uuid
              AND t.tool->>'source'='platform' AND t.tool->>'name'=${c.call.tool.name} AND t.arguments=${JSON.stringify(c.args)}::jsonb
              AND NOT EXISTS (SELECT 1 FROM bot_harness_turns h WHERE h.turn_id=t.turn_id AND h.outcome IS NOT NULL)
              AND a.kind='approval' AND a.status='approved' AND t.status='running'`;

            if (!approved.length) return yield* Effect.fail(new Invalid(`This ${label} post requires approval.`));

            // Start under the admission locks, then wait for the provider outside the transaction.
            completion = send(credentials, message, AbortSignal.timeout(20_000), messengerTransport).catch(() => ({
              error: `${label} delivery could not be confirmed. Check the conversation before resending.`,
            }));
          }),
        ),
      ),
    );
  } catch (error) {
    // Losing the DB connection while releasing locks cannot undo a write already submitted.
    if (!completion) throw error;
  }

  return completion;
}

function subscriptionPost(provider: MessengerProvider) {
  const label = messengerLabel(provider);
  const { name, replyHint } = posts[provider];

  return {
    ...define(
      name,
      `Send one text message as the subscribed ${label} bot to a channel or an enrolled DM. Find account_id and channel in list_messenger_destinations. ${replyHint} Canopy handles approval. Report delivery only when confirmed. Check the conversation before resending an unconfirmed post.`,
      object({ account_id: str, channel: str, reply_to: str, message: str }, ["account_id", "channel", "message"]),
      provider === "slack" ? "Posting as Canopy · Slack" : `Posting to ${label}`,
      (c) => sendPost(c, provider),
      "approval",
    ),
    async prepare(c: ToolContext) {
      const { accountId, channelId } = postMessage(c, provider);
      await c.core.messengers.run((s) => s.postRevision(c.options.userId, c.turn, accountId, channelId, provider));

      return { requireApproval: true };
    },
  };
}

export const subscriptionPosts = [subscriptionPost("slack"), subscriptionPost("telegram"), subscriptionPost("discord")];
