import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import {
  MAX_DIRECT_SLACK_POST_LENGTH,
  sendDirectSlackPost,
  SLACK_SUBSCRIPTION_POST_TOOL,
} from "../../messengers/direct-slack-post.ts";
import { slackAdapter } from "../../messengers/slack.ts";
import { slackTimestamp } from "../../messengers/slack-events.ts";
import { MessengerStore } from "../../messengers/store.ts";
import { isUuid } from "../../store/agent-bus-queries.ts";
import { Invalid } from "../../store/errors.ts";
import { BotStore } from "../store.ts";
import { define, object, str, type ToolContext } from "./shared.ts";

function postMessage(c: ToolContext) {
  const accountId = c.optional("account_id");
  const channelId = c.optional("channel");
  const threadId = c.optional("reply_to");
  const text = c.optional("message");

  if (!isUuid(accountId) || !slackAdapter.channelId.test(channelId))
    throw new Invalid("Choose an account and channel from your Slack subscriptions.");

  if (c.args["reply_to"] !== undefined && !slackTimestamp.test(threadId))
    throw new Invalid("Use the timestamp of the first message in the thread.");

  if (!text.trim() || text.length > MAX_DIRECT_SLACK_POST_LENGTH)
    throw new Invalid(`Enter a Slack message of up to ${MAX_DIRECT_SLACK_POST_LENGTH} characters.`);

  return { id: c.call.id, accountId, channelId, threadId, text };
}

async function sendPost(c: ToolContext) {
  const message = postMessage(c);
  const { userId, runtime, messengerTransport } = c.options;
  const { accountId, channelId } = message;
  const revision = await c.core.messengers.run((s) => s.slackPostRevision(userId, c.turn, accountId, channelId));
  const credentials = await c.core.messengers.run((s) => s.credentials(userId, accountId, messengerTransport));

  // Commit before contacting Slack. Recovery treats a running call as an uncertain write.
  await c.core.bots.run((s) => s.remoteStarted(c.turn, c.call));

  const dispatched = await runtime.runPromise(
    SqlClient.SqlClient.use((sql) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const bots = yield* BotStore;
          const messengers = yield* MessengerStore;
          yield* bots.fenced(c.turn);
          // Subscription changes lock the account before writing the route.
          yield* sql`SELECT id FROM messenger_accounts WHERE id=${accountId}::uuid
            AND owner_user_id=${userId}::uuid FOR SHARE`;
          const current = yield* messengers.slackPostRevision(userId, c.turn, accountId, channelId);

          if (current !== revision) return yield* Effect.fail(new Invalid("The Slack account changed. Try again."));

          const approved = yield* sql`SELECT a.id FROM bot_approvals a JOIN bot_tool_calls t ON t.id=a.id
            WHERE a.id=${c.call.id}::uuid AND a.turn_id=${c.turn.id}::uuid AND a.bot_id=${c.turn.bot_id}::uuid
              AND a.kind='approval' AND a.status='approved' AND t.status='running'`;

          if (!approved.length) return yield* Effect.fail(new Invalid("This Slack post requires approval."));

          // Start under the admission locks, then wait for Slack outside the transaction.
          return {
            completion: sendDirectSlackPost(
              credentials,
              message,
              AbortSignal.timeout(20_000),
              messengerTransport,
            ).catch(() => ({
              error: "Slack delivery could not be confirmed. Check the conversation before resending.",
            })),
          };
        }),
      ),
    ),
  );

  return dispatched.completion;
}

export const postSlackMessage = {
  ...define(
    SLACK_SUBSCRIPTION_POST_TOOL,
    "Post a text message as the Slack Bot app when your owner asks in private chat. Use for Slack channels in your Messages subscriptions, including when no Slack User tool is connected. Get the account ID and channel ID from list_messenger_subscriptions. For a reply, pass the first message's Slack timestamp as reply_to. Canopy handles approval. Report success only when the tool confirms delivery.",
    object({ account_id: str, channel: str, reply_to: str, message: str }, ["account_id", "channel", "message"]),
    "Posting as Canopy · Slack",
    sendPost,
    "approval",
  ),
  async prepare(c: ToolContext) {
    const { accountId, channelId } = postMessage(c);
    await c.core.messengers.run((s) => s.slackPostRevision(c.options.userId, c.turn, accountId, channelId));

    return { requireApproval: true };
  },
};
