import { postSlackMessage } from "./slack.ts";
import { slackTimestamp } from "./slack-events.ts";
import { SlackMessengerError, type SlackCredentials, type SlackTransport } from "./slack-http.ts";
import { shareSlackFiles, uploadSlackFiles } from "./slack-uploads.ts";
import type { OutboundMessage } from "./types.ts";

export const SLACK_SUBSCRIPTION_POST_TOOL = "post_slack_message";
export const MAX_DIRECT_SLACK_POST_LENGTH = 4000;

export async function sendDirectSlackPost(
  credentials: SlackCredentials,
  message: OutboundMessage,
  signal: AbortSignal,
  transport?: SlackTransport,
  publish?: (submit: () => Promise<string>) => Promise<string>,
) {
  try {
    if (message.files?.length) {
      const uploaded = await uploadSlackFiles(credentials, message.files, signal, transport);

      const submit = () =>
        shareSlackFiles(credentials, uploaded, message.channelId, message.threadId, signal, transport, message.text);

      await (publish ? publish(submit) : submit());
      const count = uploaded.length;

      return { confirmation: `Shared ${count} ${count === 1 ? "file" : "files"} in Slack as Canopy.` };
    }

    const sent = await postSlackMessage(credentials, message, signal, transport);

    if (sent.channelId !== message.channelId || !slackTimestamp.test(sent.messageId))
      throw new SlackMessengerError("unknown_write", "invalid_send_response");

    const url = `https://app.slack.com/archives/${sent.channelId}/p${sent.messageId.replace(".", "")}`;

    return {
      confirmation: `Posted in Slack as Canopy. ${url}`,
      url,
      channel_id: sent.channelId,
      message_id: sent.messageId,
    };
  } catch (error) {
    if (!(error instanceof SlackMessengerError) || error.kind === "unknown_write") throw error;

    if (error.code === "authorization_changed") return { error: "Slack access changed before the files were shared." };

    const messageText =
      error.code === "missing_scope" && message.files?.length
        ? "Slack refused the upload. Grant files:write to the Slack app and reinstall it in the workspace."
        : error.kind === "retryable"
          ? "Slack could not complete the request. The message was not posted. Try again later."
          : "Slack refused the message. Check the destination and the Canopy app’s access.";

    return { error: messageText };
  }
}
