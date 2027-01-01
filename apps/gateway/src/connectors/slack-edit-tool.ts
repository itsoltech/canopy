import { create, type JsonValue } from "@bufbuild/protobuf";
import { ConnectorToolSchema } from "@canopy/contracts";
import type { JsonObject } from "@canopy/domain";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { runDatabase } from "../database-runner.ts";
import { editHint, editProperties, editRequired, postEdit } from "../messengers/post-content.ts";
import { publishEdit } from "../messengers/publish-edit.ts";
import { editRuleKinds } from "../messengers/provider.ts";
import { requireOwnerBotTurn } from "../messengers/owner-turn.ts";
import { MessengerStore } from "../messengers/store.ts";
import { preparePostEdit, requireReservedEdit, type PreparedPostEdit } from "../messengers/store-posts.ts";
import { ConnectorStore } from "./store.ts";
import { Invalid } from "../store/errors.ts";
import type { ConnectorHost } from "./ports.ts";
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

function admitEdit(
  sql: SqlClient.SqlClient,
  source: ExecutionSource,
  post: PreparedPostEdit,
  callId: string,
  revision: string,
) {
  return Effect.gen(function* () {
    const store = yield* ConnectorStore;
    const account = yield* store.authorize(source);
    const sender = yield* store.slackMessagingSender(account);

    if (sender?.id !== post.accountId || String(sender.revision) !== revision)
      return yield* Effect.fail(new Invalid("Slack messaging changed. Check the connected account."));
    yield* requireReservedEdit(sql, post, callId);

    if ("threadId" in post) return;

    yield* requireOwnerBotTurn(sql, post.owner, {
      id: post.turnId,
      bot_id: post.botId,
      lease_token: source.botLease ?? "",
    });

    const [approved] = yield* sql`SELECT 1 FROM bot_tool_calls c JOIN bot_turns t ON t.id=c.turn_id
      JOIN bots b ON b.id=t.bot_id LEFT JOIN bot_approvals a ON a.id=c.id
      WHERE c.id=${callId} AND c.status='running' AND t.id=${post.turnId} AND t.bot_id=${post.botId}
        AND c.tool->>'source'='mcp' AND c.tool->>'remoteName'=${SLACK_EDIT_ACTION} AND c.tool->>'serverId'=${source.accountId}
        AND canopy_json_equal(c.arguments,${JSON.stringify(post.edit)})
        AND NOT EXISTS (SELECT 1 FROM bot_harness_turns h WHERE h.turn_id=t.id AND h.outcome IS NOT NULL)
        AND CASE WHEN a.id IS NULL THEN b.configuration->>'approvalPolicy'='full_access'
          ELSE a.turn_id=t.id AND a.bot_id=b.id AND a.kind='approval' AND a.status='approved'
            AND (a.allowed_by_rule IS NULL OR EXISTS (SELECT 1 FROM bot_approval_rules r
              WHERE r.id=a.allowed_by_rule->>'id' AND r.revoked_at IS NULL AND r.owner_user_id=b.owner_user_id
                AND r.bot_id=b.id AND r.kind IN ${sql.in(editRuleKinds("slack", post.next.tasks.length > 0))}
                AND r.target_id=${source.accountId}
                AND r.tool_name=${post.message.channelId})) END`;

    if (!approved) return yield* Effect.fail(new Invalid("This Slack edit needs approval. Request it again."));
  });
}

export async function prepareSlackEdit(
  host: ConnectorHost,
  source: ExecutionSource,
  revision: string,
  post: PreparedPostEdit,
  callId: string,
  signal: AbortSignal,
  checkAccess: () => Promise<void>,
) {
  const { runtime, messengerTransport: transport } = host;

  const credentials = await runDatabase(
    runtime,
    MessengerStore.use((store) => store.credentials(post.owner, post.accountId, transport)),
  );

  return async (): Promise<JsonValue> => {
    const result = await publishEdit({
      runtime,
      credentials,
      signal,
      transport,
      callId,
      post,
      admit: async (send) => {
        const start = async () => {
          await checkAccess();

          return runDatabase(
            runtime,
            SqlClient.SqlClient.use((sql) =>
              sql.withTransaction(
                Effect.gen(function* () {
                  yield* admitEdit(sql, source, post, callId, revision);
                  const completion = send();
                  void completion.catch(() => {});

                  return { completion };
                }),
              ),
            ),
          );
        };

        // The reservation commits asynchronously. Re-enter the turn fence for the actual write.
        const started = source.threadId ? await host.withTurnPermissionMutation(source.threadId, start) : await start();

        return started.completion;
      },
    });

    return "error" in result
      ? { isError: true, content: [{ type: "text", text: result.error }] }
      : slackWriteResult(result.confirmation, result.message_id, result.version);
  };
}
