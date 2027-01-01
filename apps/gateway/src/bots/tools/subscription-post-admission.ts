import { runDatabase } from "../../database-runner.ts";
import { isSqlite, rowLock, uuidSet } from "../storage.ts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { editRuleKinds, messengerLabel, type MessengerProvider } from "../../messengers/provider.ts";
import { MessengerStore } from "../../messengers/store.ts";
import { requireReservedEdit, type PreparedPostEdit } from "../../messengers/store-posts.ts";
import { lockModuleAdmission } from "../../store/module-access.ts";
import { Invalid } from "../../store/errors.ts";
import { botHasFullAccess } from "../approval-admission.ts";
import { BotStore } from "../store.ts";
import { postFileRows } from "./subscription-post-files.ts";
import { requireSlackCallbackTarget } from "../slack-callback-target.ts";
import type { ToolContext } from "./shared.ts";

export interface PostDestination {
  accountId: string;
  channelId: string;
  threadId: string;
  attachmentIds: readonly string[];
  edit?: PreparedPostEdit;
}

function authorizePost(
  sql: SqlClient.SqlClient,
  c: ToolContext,
  provider: MessengerProvider,
  message: PostDestination,
  revision: string,
) {
  return Effect.gen(function* () {
    const { userId } = c.host;
    const { accountId, channelId, attachmentIds } = message;
    const scoped = c.call.tool.sourceSlackReply;
    const kinds = message.edit ? editRuleKinds(provider, message.edit.next.tasks.length > 0) : [`${provider}_post`];
    const label = messengerLabel(provider);

    if (scoped || attachmentIds.length) yield* lockModuleAdmission(sql, userId);

    if (attachmentIds.length) {
      // Settings (including their first insert) and native connector downloads can change during upload.
      yield* sql`SELECT a.id FROM connector_accounts a WHERE a.owner_user_id=${userId} AND EXISTS (
        SELECT 1 FROM attachments f JOIN bot_tool_calls call ON call.turn_id=f.bot_turn_id
        JOIN connector_executions e ON e.id=call.id AND e.bot_id=f.bot_id AND e.account_id=a.id
        WHERE f.id IN (${uuidSet(sql, attachmentIds)}) AND f.bot_id=${c.turn.bot_id} AND f.slack_file_id IS NOT NULL
          AND e.result->'canopy_attachment'->>'attachmentId'=(f.id || '')) ORDER BY a.id ${rowLock(sql, sql`FOR SHARE`)}`;
    }

    const bots = yield* BotStore;
    const turn = yield* bots.fenced(c.turn);
    // Ingest, message edits and route updates each lock the corresponding messenger account.
    yield* sql`SELECT a.id FROM messenger_accounts a WHERE a.owner_user_id=${userId} AND (
      a.id=${accountId} OR EXISTS (SELECT 1 FROM bot_channel_conversations c JOIN bot_channel_routes r ON r.id=c.route_id
        WHERE r.account_id=a.id AND r.bot_id=${turn.bot_id} AND (c.id=${turn.conversation_id} OR EXISTS(
          SELECT 1 FROM attachments f JOIN bot_turns t ON t.id=f.bot_turn_id AND t.bot_id=f.bot_id
          WHERE f.id IN (${uuidSet(sql, attachmentIds)}) AND t.bot_id=r.bot_id AND t.conversation_id=c.id))))
      ORDER BY a.id ${rowLock(sql, sql`FOR SHARE`)}`;

    const messengers = yield* MessengerStore;

    const current = scoped
      ? (yield* requireSlackCallbackTarget(sql, userId, turn, message)).revision
      : yield* messengers.postRevision(userId, turn, accountId, channelId, provider);

    if (current !== revision) return yield* Effect.fail(new Invalid(`The ${label} account changed. Try again.`));

    if (message.edit) yield* requireReservedEdit(sql, message.edit, c.call.id);

    const args = JSON.stringify(c.args);
    const matchesArgs = isSqlite(sql) ? sql`canopy_json_equal(t.arguments, ${args})` : sql`t.arguments=${args}::jsonb`;

    const [row] = yield* sql<{ approved: boolean | number | null }>`SELECT CASE WHEN a.id IS NOT NULL THEN
        a.turn_id=${turn.id} AND a.bot_id=${turn.bot_id} AND a.kind='approval' AND a.status='approved'
        AND (CASE WHEN ${!!scoped} THEN a.allowed_by_rule IS NULL AND a.answered_at IS NOT NULL ELSE
          a.allowed_by_rule IS NULL OR EXISTS (SELECT 1 FROM bot_approval_rules r
          WHERE (r.id || '')=a.allowed_by_rule->>'id' AND r.revoked_at IS NULL
            AND r.owner_user_id=${userId} AND r.bot_id=a.bot_id AND r.kind IN ${sql.in(kinds)}
            AND r.target_id=${accountId.toLowerCase()} AND r.tool_name=${channelId}) END) END AS approved
      FROM bot_tool_calls t LEFT JOIN bot_approvals a ON a.id=t.id
      WHERE t.id=${c.call.id} AND t.turn_id=${turn.id}
        AND t.tool->>'source'='platform' AND t.tool->>'name'=${c.call.tool.name} AND ${matchesArgs}
        AND NOT EXISTS (SELECT 1 FROM bot_harness_turns h WHERE h.turn_id=t.turn_id AND h.outcome IS NOT NULL)
        AND t.status='running'`;

    const allowed =
      row?.approved === null && !scoped ? yield* botHasFullAccess(sql, userId, turn.bot_id) : Boolean(row?.approved);

    if (!allowed) return yield* Effect.fail(new Invalid(`This ${label} action needs approval. Request it again.`));

    yield* postFileRows(sql, c, provider, attachmentIds);
  });
}

/** Start the network operation under the final admission locks, then await the outcome outside the transaction. */
export async function admittedPost<R>(
  c: ToolContext,
  provider: MessengerProvider,
  message: PostDestination,
  revision: string,
  submit: () => Promise<R>,
  admissionError?: Error,
): Promise<R> {
  let completion: Promise<R> | undefined;

  try {
    await runDatabase(
      c.host.runtime,
      SqlClient.SqlClient.use((sql) =>
        sql.withTransaction(
          Effect.gen(function* () {
            yield* authorizePost(sql, c, provider, message, revision);
            completion = submit();
            // A transport can fail before COMMIT returns. Observe the rejection while retaining it for the caller.
            void completion.catch(() => {});
          }),
        ),
      ),
    );
  } catch (error) {
    // Losing the DB connection while releasing locks cannot undo a write already submitted.
    if (!completion) throw admissionError ?? error;
  }

  if (!completion) throw new Invalid("The post could not start.");

  return completion;
}
