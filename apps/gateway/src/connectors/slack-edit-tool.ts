import { create, type JsonValue } from "@bufbuild/protobuf";
import { ConnectorToolSchema } from "@canopy/contracts";
import type { JsonObject } from "@canopy/domain";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { editHint, editProperties, editRequired, postEdit } from "../messengers/post-content.ts";
import { preparePostEdit } from "../messengers/store-posts.ts";
import { Invalid } from "../store/errors.ts";
import type { AccountRow, ExecutionSource } from "./records.ts";
import { SLACK_EDIT_ACTION, slackEditName, slackPostName } from "./slack-post-action.ts";

export function slackEditTool(row: Pick<AccountRow, "id" | "namespace" | "name">) {
  return create(ConnectorToolSchema, {
    accountId: row.id,
    accountName: row.name,
    connectorType: "slack",
    name: slackEditName(row),
    remoteName: SLACK_EDIT_ACTION,
    description: `Slack · ${row.name}: ${editHint} Use only for posts from ${slackPostName(row)}.`,
    inputSchemaJson: JSON.stringify({
      type: "object",
      properties: editProperties,
      required: editRequired,
      additionalProperties: false,
    }),
  });
}

export function connectorEdit(source: ExecutionSource, args: JsonObject) {
  const change = postEdit(args);

  return SqlClient.SqlClient.use((sql) =>
    Effect.gen(function* () {
      const [sender] = yield* sql<{ id: string }>`SELECT a.id FROM messenger_accounts a
        JOIN connector_accounts c ON c.id=a.connector_account_id AND c.owner_user_id=a.owner_user_id
        WHERE c.id=${source.accountId} AND a.owner_user_id=${source.userId} AND a.deleted_at IS NULL
          AND c.status='connected' AND c.connector_type='slack'
          AND (${!!source.threadId} OR c.all_bots OR EXISTS (SELECT 1 FROM connector_bot_grants g
            WHERE g.account_id=c.id AND g.bot_id=${source.botId ?? null}))`;

      const author = source.threadId
        ? { threadId: source.threadId }
        : source.botId && source.turnId
          ? { botId: source.botId, turnId: source.turnId }
          : undefined;

      if (!sender || !author) return yield* Effect.fail(new Invalid("Check access to the Slack account."));

      return yield* preparePostEdit(
        sql,
        {
          ...author,
          owner: source.userId,
          accountId: sender.id,
          provider: "slack",
          connectorId: source.accountId,
        },
        change,
      );
    }),
  );
}

export function slackWriteResult(confirmation: string, message_id: string, version: number): JsonValue {
  return {
    content: [
      { type: "text", text: confirmation },
      { type: "text", text: JSON.stringify({ message_id, version }) },
    ],
  };
}
