import { SqlClient } from "effect/sql";
import { postContent, renderPost, progressHint, taskParameters, checkPostLength } from "../messengers/post-content.ts";
import { savePost } from "../messengers/store-posts.ts";
import { slackEditTool, slackWriteResult } from "./slack-edit-tool.ts";
import { ordinaryTools } from "./batch-tools.ts";
import { runDatabase } from "../database-runner.ts";
import { create, type JsonValue } from "@bufbuild/protobuf";
import { ConnectorToolSchema, type ConnectorTool } from "@canopy/contracts";
import type { AttachmentLimits, JsonObject } from "@canopy/domain";
import { Option, Schema } from "effect";
import { MessengerStore } from "../messengers/store.ts";
import type { SlackTransport } from "../messengers/slack.ts";
import { MAX_DIRECT_SLACK_POST_LENGTH, sendDirectSlackPost } from "../messengers/direct-slack-post.ts";
import type { OutboundFile } from "../messengers/types.ts";
import type { ConnectorRuntime } from "./ports.ts";
import type { AccountRow, ExecutionSource } from "./store.ts";
import {
  SLACK_DOWNLOAD_ACTION,
  SLACK_DOWNLOAD_SUFFIX,
  slackDownloadTool,
  supportsSlackDownload,
} from "./slack-download-tool.ts";

import { MAX_REPLY_FILES } from "../messengers/provider.ts";
import { Invalid } from "../store/errors.ts";
import { slackPostFiles } from "./slack-post-files.ts";
import { githubRepositoryTools } from "./github-repository-tools.ts";

import { SLACK_POST_ACTION, slackPostName, slackEditName, slackWrite } from "./slack-post-action.ts";

export { SLACK_POST_ACTION, slackPostName };

type ToolAccount = Pick<
  AccountRow,
  "id" | "name" | "connector_type" | "namespace" | "auth_kind" | "github_allow_writes"
>;

const channelPattern = /^[CDG][A-Z0-9]{1,31}$/;
const timestampPattern = /^\d{1,16}\.\d{1,16}$/;
const maxLength = MAX_DIRECT_SLACK_POST_LENGTH;

const SlackPost = Schema.Struct({
  channel: Schema.String.check(Schema.isPattern(channelPattern)),
  reply_to: Schema.optionalKey(Schema.String.check(Schema.isPattern(timestampPattern))),
  message: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(maxLength), Schema.isPattern(/\S/))),
  tasks: Schema.optionalKey(Schema.Array(Schema.String)),
  attachment_ids: Schema.optionalKey(
    Schema.NonEmptyArray(Schema.String.check(Schema.isUUID())).check(
      Schema.isMaxLength(MAX_REPLY_FILES),
      Schema.makeFilter((ids) => new Set(ids.map((id) => id.toLowerCase())).size === ids.length),
    ),
  ),
}).check(
  Schema.makeFilter((input) =>
    input.tasks ? !!input.message && !input.attachment_ids : !!input.message || !!input.attachment_ids,
  ),
);

const decode = Schema.decodeUnknownSync(SlackPost, { onExcessProperty: "error" });
const decodeOption = Schema.decodeUnknownOption(SlackPost, { onExcessProperty: "error" });

export function slackPostTool(row: ToolAccount, filesEnabled = false) {
  return create(ConnectorToolSchema, {
    accountId: row.id,
    accountName: row.name,
    connectorType: "slack",
    name: slackPostName(row),
    remoteName: SLACK_POST_ACTION,
    description: `Slack · ${row.name}: Post a message immediately as the Canopy Slack app. Use when the owner authorized sending to this destination, including standing instructions for follow-ups. Canopy checks approval. Use a Slack conversation ID the app can post to. When replying in a Slack thread, set reply_to to its parent message timestamp. Report success only when the tool confirms delivery.${progressHint} Use ${slackEditName(row)} for changes.${filesEnabled ? " To send files from this bot conversation, including files returned by a delegated thread, pass their Canopy attachment_ids. You can omit the message when sending only files." : ""}`,
    inputSchemaJson: JSON.stringify({
      type: "object",
      properties: {
        channel: { type: "string", pattern: channelPattern.source, description: "Slack conversation ID" },
        reply_to: { type: "string", pattern: timestampPattern.source, description: "Parent message timestamp" },
        ...(filesEnabled && {
          attachment_ids: {
            type: "array",
            items: { type: "string", format: "uuid" },
            minItems: 1,
            maxItems: MAX_REPLY_FILES,
            uniqueItems: true,
            description: "Canopy attachment IDs from this conversation, in posting order.",
          },
        }),
        tasks: taskParameters,
        message: {
          type: "string",
          maxLength,
          description:
            "Message in Markdown. To deliberately mention a person, use <@USER_ID> with their Slack user ID.",
        },
      },
      required: filesEnabled ? ["channel"] : ["channel", "message"],
      additionalProperties: false,
    }),
  });
}

export function connectorToolCatalog(
  row: ToolAccount,
  remote: readonly ConnectorTool[],
  slackPost: boolean,
  slackDownload: boolean,
  postFiles = false,
) {
  if (row.connector_type === "github_repository") return githubRepositoryTools(row);

  const tools = ordinaryTools(remote).flatMap((tool) =>
    slackWrite(tool.remoteName) ||
    tool.remoteName === SLACK_DOWNLOAD_ACTION ||
    tool.name.endsWith(SLACK_DOWNLOAD_SUFFIX) ||
    (row.connector_type === "slack" && [slackPostName(row), slackEditName(row)].includes(tool.name))
      ? []
      : [{ ...tool, accountName: row.name }],
  );

  if (slackPost && row.connector_type === "slack") tools.unshift(slackPostTool(row, postFiles), slackEditTool(row));

  if (slackDownload && supportsSlackDownload(row)) tools.unshift(slackDownloadTool(row));

  return tools;
}

export function slackPostChannel(args: JsonObject) {
  const input = Option.getOrUndefined(decodeOption(args));

  if (input?.tasks) {
    const draft = postContent(input.message ?? "", input.tasks);
    checkPostLength("slack", renderPost(draft), draft.tasks.length);
  }

  return input?.channel;
}

export async function prepareSlackPost(
  runtime: ConnectorRuntime,
  source: ExecutionSource,
  senderId: string,
  args: JsonObject,
  callId: string,
  attachmentLimits: () => Promise<AttachmentLimits>,
  signal: AbortSignal,
  transport?: SlackTransport,
) {
  const input = decode(args);
  const content = postContent(input.message ?? "", input.tasks);

  const credentials = await runDatabase(
    runtime,
    MessengerStore.use((s) => s.credentials(source.userId, senderId, transport)),
  );

  let files: OutboundFile[] = [];

  if (input.attachment_ids) {
    try {
      files = await runDatabase(runtime, slackPostFiles(source, input.attachment_ids, await attachmentLimits()));
    } catch (error) {
      const text =
        error instanceof Invalid
          ? error.message
          : "Could not read the selected files. Choose files from this bot conversation.";

      return async (): Promise<JsonValue> => ({ isError: true, content: [{ type: "text", text }] });
    }
  }

  return async (): Promise<JsonValue> => {
    const result = await sendDirectSlackPost(
      credentials,
      {
        id: callId,
        accountId: senderId,
        channelId: input.channel,
        threadId: input.reply_to ?? "",
        text: renderPost(content),
        files,
      },
      signal,
      transport,
    );

    if (result.error !== undefined) return { isError: true, content: [{ type: "text", text: result.error }] };

    if (!result.message_id) return { content: [{ type: "text", text: result.confirmation }] };
    const messageId = result.message_id;

    await runDatabase(
      runtime,
      SqlClient.SqlClient.use((sql) =>
        savePost(
          sql,
          {
            owner: source.userId,
            accountId: senderId,
            channelId: input.channel,
            messageId,
            callId,
            connector: true,
          },
          content,
        ),
      ),
    );

    return slackWriteResult(result.confirmation, messageId, 1);
  };
}
