import {
  editHint,
  editProperties,
  editRequired,
  postEdit,
  postContent,
  postLimits,
  postLength,
  renderPost,
  taskParameters,
  progressHint,
} from "../../messengers/post-content.ts";
import { publishEdit } from "../../messengers/publish-edit.ts";
import { preparePostEdit } from "../../messengers/store-posts.ts";
import { runDatabase } from "../../database-runner.ts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { sendDirectSlackPost, SLACK_SUBSCRIPTION_POST_TOOL } from "../../messengers/direct-slack-post.ts";
import {
  DISCORD_SUBSCRIPTION_POST_TOOL,
  sendDirectDiscordPost,
  validDiscordSnowflake,
} from "../../messengers/discord-text.ts";
import { SlackMessengerError } from "../../messengers/slack-http.ts";
import { fileApprovalPrompt, forwardingIds } from "../forwarding.ts";
import { approvalPrompt } from "../policy.ts";
import { admittedPost } from "./subscription-post-admission.ts";
import { postFileRows, readPostFiles } from "./subscription-post-files.ts";
import { slackChannelId, slackTimestamp } from "../../messengers/slack-events.ts";
import {
  MAX_REPLY_FILES,
  messengerProviders,
  messengerLabel,
  type MessengerProvider,
} from "../../messengers/provider.ts";
import {
  MAX_TELEGRAM_CAPTION_LENGTH,
  sendDirectTelegramPost,
  TELEGRAM_SUBSCRIPTION_POST_TOOL,
  validTelegramMessageId,
} from "../../messengers/telegram-text.ts";
import { isUuid } from "../../store/agent-bus-queries.ts";
import { Invalid } from "../../store/errors.ts";
import { messengerActivityContext } from "../../messengers/activity-label.ts";
import { requireSlackCallbackTarget, type SlackCallbackTarget } from "../slack-callback-target.ts";
import type { ToolResult, ToolSpec } from "../types.ts";
import { define, object, str, type ToolContext } from "./shared.ts";

const posts = {
  slack: {
    name: SLACK_SUBSCRIPTION_POST_TOOL,
    channel: (id: string) => slackChannelId.test(id),
    reply: (id: string) => slackTimestamp.test(id),
    replyHint: "For a thread reply, pass the first message's Slack timestamp as reply_to.",
    send: sendDirectSlackPost,
  },
  telegram: {
    name: TELEGRAM_SUBSCRIPTION_POST_TOOL,
    channel: (id: string) => /^-?[1-9]\d{0,15}$/.test(id) && Number.isSafeInteger(Number(id)),
    reply: validTelegramMessageId,
    replyHint: "For a reply, pass the Telegram message ID in this chat as reply_to.",
    send: sendDirectTelegramPost,
  },
  discord: {
    name: DISCORD_SUBSCRIPTION_POST_TOOL,
    channel: validDiscordSnowflake,
    reply: validDiscordSnowflake,
    replyHint: "For a reply, pass the Discord message ID in this channel as reply_to.",
    send: sendDirectDiscordPost,
  },
};

function postMessage(c: ToolContext, provider: MessengerProvider) {
  const accountId = c.optional("account_id");
  const channelId = c.optional("channel");
  const threadId = c.optional("reply_to");
  const input = c.optional("message");
  const content = postContent(input.trim() ? input : "", c.args["tasks"]);
  const text = renderPost(content);
  const attachmentIds = forwardingIds(c.args).map((id) => id.toLowerCase());
  const spec = posts[provider];
  const label = messengerLabel(provider);

  if (content.tasks.length && (attachmentIds.length || c.call.tool.sourceSlackReply))
    throw new Invalid("Send progress as a separate text post.");

  if (c.call.tool.sourceSlackReply && (attachmentIds.length || !threadId))
    throw new Invalid("Send a text reply to the original Slack thread.");

  if (!isUuid(accountId) || !spec.channel(channelId))
    throw new Invalid(`Choose an account and channel from your ${label} subscriptions.`);

  if (c.args["reply_to"] !== undefined && !spec.reply(threadId)) throw new Invalid(spec.replyHint);

  if (new Set(attachmentIds).size !== attachmentIds.length || attachmentIds.length > MAX_REPLY_FILES)
    throw new Invalid(`Choose up to ${MAX_REPLY_FILES} distinct attachments from list_attachments.`);

  const length = postLength(provider, text, content.tasks.length);

  if (provider === "telegram" && attachmentIds.length && length > MAX_TELEGRAM_CAPTION_LENGTH)
    throw new Invalid(`Enter a Telegram caption of up to ${MAX_TELEGRAM_CAPTION_LENGTH} characters.`);

  if ((!text && !attachmentIds.length) || length > postLimits[provider])
    throw new Invalid(`Enter a ${label} message of up to ${postLimits[provider]} characters or attach a file.`);

  return { id: c.call.id, accountId, channelId, threadId, text, attachmentIds };
}

function scopedSlackTarget(c: ToolContext, message: ReturnType<typeof postMessage>) {
  return runDatabase(
    c.host.runtime,
    SqlClient.SqlClient.use((sql) => requireSlackCallbackTarget(sql, c.host.userId, c.turn, message)),
  );
}

async function sendPost(c: ToolContext, provider: MessengerProvider) {
  const message = postMessage(c, provider);
  const label = messengerLabel(provider);
  const { userId, runtime, messengerTransport } = c.host;
  const { accountId, channelId, attachmentIds } = message;

  const revision = c.call.tool.sourceSlackReply
    ? (await scopedSlackTarget(c, message)).revision
    : await c.host.messengers.run((s) => s.postRevision(userId, c.turn, accountId, channelId, provider));

  const credentials = await c.host.messengers.run((s) => s.credentials(userId, accountId, messengerTransport));

  const files = attachmentIds.length
    ? await runDatabase(
        runtime,
        SqlClient.SqlClient.use((sql) =>
          postFileRows(sql, c, provider, attachmentIds).pipe(Effect.flatMap(readPostFiles)),
        ),
      )
    : [];

  // Commit before contacting the provider. Recovery treats a running call as an uncertain write.
  await c.host.bots.run((s) => s.remoteStarted(c.turn, c.call));

  return admittedPost<ToolResult>(c, provider, message, revision, () => {
    const outbound = { ...message, files };
    const signal = AbortSignal.timeout(files.length ? 120_000 : 20_000);

    const send =
      provider === "slack" && files.length
        ? sendDirectSlackPost(credentials, outbound, signal, messengerTransport, (submit) =>
            admittedPost(
              c,
              provider,
              message,
              revision,
              submit,
              new SlackMessengerError("configuration", "authorization_changed"),
            ),
          )
        : posts[provider].send(credentials, outbound, signal, messengerTransport);

    return send
      .then((result) =>
        !files.length && !c.call.tool.sourceSlackReply && result.confirmation ? { ...result, version: 1 } : result,
      )
      .catch(() => ({
        error: `${label} delivery could not be confirmed. Check the conversation before resending.`,
      }));
  });
}

function postSpec(provider: MessengerProvider, files: boolean) {
  const label = messengerLabel(provider);

  return {
    description: `Send one post as the subscribed ${label} bot to a channel or an enrolled DM. Find account_id and channel in list_messenger_destinations. ${posts[provider].replyHint}${files ? " To send files, pass attachment_ids from list_attachments in posting order and an optional message." : ""} Canopy handles approval. Report delivery only when confirmed. Check the conversation before resending an unconfirmed post.${progressHint} Use edit_${provider}_message for changes.`,
    parameters: object(
      {
        account_id: str,
        channel: str,
        reply_to: str,
        message: str,
        tasks: taskParameters,
        ...(files && {
          attachment_ids: {
            type: "array",
            items: { type: "string", format: "uuid" },
            maxItems: MAX_REPLY_FILES,
            uniqueItems: true,
          },
        }),
      },
      files ? ["account_id", "channel"] : ["account_id", "channel", "message"],
    ),
  };
}

function subscriptionPost(provider: MessengerProvider) {
  const label = messengerLabel(provider);
  const { name } = posts[provider];
  const { description, parameters } = postSpec(provider, true);
  const phrase = provider === "slack" ? "Posting as Canopy · Slack" : `Posting to ${label}`;

  return {
    ...define(name, description, parameters, phrase, (c) => sendPost(c, provider), "approval"),
    async prepare(c: ToolContext) {
      const message = postMessage(c, provider);
      const { accountId, channelId, attachmentIds } = message;

      if (c.call.tool.sourceSlackReply) {
        const target = await scopedSlackTarget(c, message);
        const to = messengerActivityContext(target.account, target.channelId, target.threadId, target.direct);

        return { prompt: `Needs approval · Replying in Slack\n${to}\n\n${message.text}` };
      }

      await c.host.messengers.run((s) => s.postRevision(c.host.userId, c.turn, accountId, channelId, provider));

      if (c.args["tasks"])
        return {
          requireApproval: true,
          prompt: approvalPrompt(
            c.call.tool,
            {
              account_id: accountId,
              channel: channelId,
              ...(message.threadId && { reply_to: message.threadId }),
              message: message.text,
            },
            phrase,
          ),
        };

      if (!attachmentIds.length) return { requireApproval: true };

      const files = await runDatabase(
        c.host.runtime,
        SqlClient.SqlClient.use((sql) => postFileRows(sql, c, provider, attachmentIds)),
      );

      return { requireApproval: true, ...fileApprovalPrompt(approvalPrompt(c.call.tool, c.args, phrase), files) };
    },
  };
}

export function textOnlySubscriptionPost(tool: ToolSpec): ToolSpec {
  const provider = messengerProviders.find((key) => posts[key].name === tool.name);

  return provider ? { ...tool, ...postSpec(provider, false) } : tool;
}

export const subscriptionPosts = [subscriptionPost("slack"), subscriptionPost("telegram"), subscriptionPost("discord")];

async function prepareEdit(c: ToolContext, provider: MessengerProvider) {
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
  const { post, revision } = await prepareEdit(c, provider);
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
      const { post } = await prepareEdit(c, provider);
      const { channelId, messageId, text } = post.message;

      return {
        requireApproval: true,
        prompt: `Needs approval · ${phrase}\n${post.account} · ${channelId} · ${messageId}\n\n${text}`,
      };
    },
  };
});

export function sourceSlackReplyTool(target: SlackCallbackTarget): ToolSpec {
  const fixed = (value: string) => ({ ...str, enum: [value] });

  return {
    name: SLACK_SUBSCRIPTION_POST_TOOL,
    source: "platform",
    sourceSlackReply: true,
    dangerous: true,
    description: `When the delegated report calls for a Slack update, use this tool to propose a concise public reply in its original Slack thread (account_id "${target.accountId}", channel "${target.channelId}", reply_to "${target.threadId}"). Include only what the Slack conversation needs. Canopy will ask the owner to approve the exact text. Report delivery only after confirmation.`,
    parameters: object(
      {
        account_id: fixed(target.accountId),
        channel: fixed(target.channelId),
        reply_to: fixed(target.threadId),
        message: str,
      },
      ["account_id", "channel", "reply_to", "message"],
    ),
  };
}
