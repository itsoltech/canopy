import { SLACK_EDIT_ACTION } from "../connectors/slack-post-action.ts";
import { connectorEdit } from "../connectors/slack-edit-tool.ts";
import { renderPost, postContent } from "../messengers/post-content.ts";
import { SLACK_POST_ACTION, slackPostChannel } from "../connectors/slack-post-tool.ts";
import { slackPostFileRows } from "../connectors/slack-post-files.ts";
import { Predicate } from "effect";
import { runDatabase } from "../database-runner.ts";
import { Invalid } from "../store/errors.ts";
import { fileApprovalPrompt, forwardingIds } from "./forwarding.ts";
import { approvalPrompt, statusPhrase } from "./policy.ts";
import type { BotPlatformHost } from "./ports.ts";
import type { BotTurn, PreparedBotTool, StoredCall } from "./types.ts";

export async function prepareSlackApproval(
  host: BotPlatformHost,
  turn: BotTurn,
  call: StoredCall,
): Promise<PreparedBotTool | undefined> {
  if (call.tool.remoteName === SLACK_EDIT_ACTION && call.tool.serverId) {
    const post = await runDatabase(
      host.runtime,
      connectorEdit(
        {
          userId: host.userId,
          accountId: call.tool.serverId,
          botId: turn.bot_id,
          turnId: turn.id,
        },
        call.arguments,
      ),
    );

    const { channelId, messageId, text } = post.message;

    return {
      prompt: `Needs approval · Editing a Slack message\n${post.account} · ${channelId} · ${messageId}\n\n${text}`,
    };
  }

  if (call.tool.remoteName === SLACK_POST_ACTION && call.arguments["tasks"] !== undefined) {
    const channel = slackPostChannel(call.arguments);
    const heading = call.arguments["message"];

    if (!channel || !Predicate.isString(heading)) throw new Invalid("Send progress as a separate text post.");
    const message = renderPost(postContent(heading, call.arguments["tasks"]));
    const { tasks: _tasks, ...destination } = call.arguments;

    return { prompt: approvalPrompt(call.tool, { ...destination, message }, statusPhrase(call.tool)) };
  }

  if (call.tool.remoteName === SLACK_POST_ACTION && call.arguments["attachment_ids"] !== undefined) {
    if (!slackPostChannel(call.arguments)) throw new Invalid("Choose a Slack conversation and valid attachment IDs.");

    const files = await runDatabase(
      host.runtime,
      slackPostFileRows(
        { userId: host.userId, botId: turn.bot_id, turnId: turn.id, botLease: turn.lease_token },
        forwardingIds(call.arguments),
        await host.attachmentLimits(),
      ),
    );

    return fileApprovalPrompt(approvalPrompt(call.tool, call.arguments, statusPhrase(call.tool)), files);
  }

  return undefined;
}
