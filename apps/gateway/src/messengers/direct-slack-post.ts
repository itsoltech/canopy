import { slackAdapter } from "./slack.ts";
import { slackTimestamp } from "./slack-events.ts";
import { SlackMessengerError, type SlackCredentials, type SlackTransport } from "./slack-http.ts";
import type { OutboundMessage } from "./types.ts";

export const SLACK_SUBSCRIPTION_POST_TOOL = "post_slack_message";
export const MAX_DIRECT_SLACK_POST_LENGTH = 4000;

export async function sendDirectSlackPost(
  credentials: SlackCredentials,
  message: OutboundMessage,
  signal: AbortSignal,
  transport?: SlackTransport,
) {
  try {
    const sent = await slackAdapter.send(credentials, message, signal, transport);

    if (!message.text) {
      const count = message.files?.length ?? 0;

      return { confirmation: `Shared ${count} ${count === 1 ? "file" : "files"} in Slack as Canopy.` };
    }

    if (sent.channelId !== message.channelId || !slackTimestamp.test(sent.messageId))
      throw new SlackMessengerError("unknown_write", "invalid_send_response");

    const url = `https://app.slack.com/archives/${sent.channelId}/p${sent.messageId.replace(".", "")}`;

    return { confirmation: `Posted in Slack as Canopy. ${url}`, url };
  } catch (error) {
    if (!(error instanceof SlackMessengerError) || error.kind === "unknown_write") throw error;

    const messageText =
      error.code === "missing_scope" && message.files?.length
        ? "Slack refused the upload. Grant files:write to the Slack app and reinstall it in the workspace."
        : error.kind === "retryable"
          ? "Slack could not complete the request. The message was not posted. Try again later."
          : "Slack refused the message. Check the destination and the Canopy app’s access.";

    return { error: messageText };
  }
}
