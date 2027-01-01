import { SqlClient } from "effect/sql";
import { runDatabase } from "../../database-runner.ts";
import { editHint, editProperties, editRequired, postEdit } from "../../messengers/post-content.ts";
import { messengerLabel, messengerProviders, type MessengerProvider } from "../../messengers/provider.ts";
import { publishEdit } from "../../messengers/publish-edit.ts";
import { preparePostEdit } from "../../messengers/store-posts.ts";
import { isUuid } from "../../store/agent-bus-queries.ts";
import { Invalid } from "../../store/errors.ts";
import { define, object, str, type ToolContext } from "./shared.ts";
import { admittedPost } from "./subscription-post-admission.ts";

async function prepare(c: ToolContext, provider: MessengerProvider) {
  const { account_id: _accountId, ...args } = c.args;
  const accountId = c.optional("account_id");
  const { userId: owner, runtime } = c.host;
  const edit = postEdit(args);

  if (!isUuid(accountId)) throw new Invalid("Choose an account from your subscriptions.");

  const revision = await c.host.messengers.run((s) => s.postRevision(owner, c.turn, accountId, edit.channel, provider));
  const scope = { owner, provider, accountId, botId: c.turn.bot_id, turnId: c.turn.id };

  const post = await runDatabase(
    runtime,
    SqlClient.SqlClient.use((sql) => preparePostEdit(sql, scope, edit)),
  );

  return { post, revision };
}

async function editSubscriptionPost(c: ToolContext, provider: MessengerProvider) {
  const { post, revision } = await prepare(c, provider);
  const { runtime, messengerTransport, userId } = c.host;
  const { accountId, message } = post;
  const credentials = await c.host.messengers.run((s) => s.credentials(userId, accountId, messengerTransport));
  const destination = { accountId, channelId: message.channelId, threadId: "", attachmentIds: [], edit: post };

  await c.host.bots.run((s) => s.remoteStarted(c.turn, c.call));

  return publishEdit({
    runtime,
    post,
    credentials,
    callId: c.call.id,
    signal: AbortSignal.timeout(20_000),
    transport: messengerTransport,
    admit: (send) => admittedPost(c, provider, destination, revision, send),
  });
}

export const subscriptionEdits = messengerProviders.map((provider) => {
  const label = messengerLabel(provider);
  const phrase = `Editing a ${label} message`;

  const legacy =
    provider === "slack"
      ? " For an older Slack link ending in /p followed by 16 digits, use those digits with a dot before the last 6."
      : "";

  return {
    ...define(
      `edit_${provider}_message`,
      `${editHint} Use the same account_id and channel as post_${provider}_message.${legacy}`,
      object({ account_id: str, ...editProperties }, ["account_id", ...editRequired]),
      phrase,
      (c) => editSubscriptionPost(c, provider),
      "approval",
    ),
    async prepare(c: ToolContext) {
      const { post } = await prepare(c, provider);
      const { channelId, messageId, text } = post.message;

      return {
        requireApproval: true,
        prompt: `Needs approval · ${phrase}\n${post.account} · ${channelId} · ${messageId}\n\n${text}`,
      };
    },
  };
});
