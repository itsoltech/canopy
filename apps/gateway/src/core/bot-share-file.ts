import type { AttachmentLimits } from "@canopy/domain";
import { Effect } from "effect";
import { SqlClient, type Statement } from "effect/sql";
import { botMemoryAccess } from "../bots/memory.ts";
import { sharedBotTurn } from "../bots/shared-origin.ts";
import type { BotTurn } from "../bots/types.ts";
import type { ToolContext } from "../bots/tools/shared.ts";
import { SLACK_DOWNLOAD_ACTION } from "../connectors/slack-download-tool.ts";
import { inboundSlackFileSource } from "../messengers/conversation-access.ts";
import type { AttachmentRow } from "../store/attachments.ts";
import { botSourceFileAvailable } from "../messengers/store-inbound-files.ts";
import { isUuid } from "../store/agent-bus-queries.ts";
import { Invalid } from "../store/errors.ts";
import { coreState } from "./core-context.ts";

/** Shared turns see earlier published files across verified sources. Other callers retain their scoped history. */
export function botFileTurns(sql: SqlClient.SqlClient, shared: boolean, scopedHistory: Statement.Fragment) {
  const history = shared ? sharedBotTurn(sql) : scopedHistory;

  return sql`(t.id=current_turn.id OR ((t.created_at,t.id)<(current_turn.created_at,current_turn.id) AND ${history}))`;
}

/** References belong to sent messages or files already admitted to a messenger reply. */
function publishedBotFile(sql: SqlClient.SqlClient) {
  return sql`${botSourceFileAvailable(sql)} AND (EXISTS (SELECT 1 FROM bot_messages m WHERE m.turn_id=t.id AND m.bot_id=t.bot_id
      AND NOT starts_with(m.message_key,'activity:post:') AND m.attachments @> jsonb_build_array(jsonb_build_object('id',a.id::text)))
    OR (t.conversation_id IS NOT NULL AND EXISTS (SELECT 1 FROM messenger_outbound_files f
      WHERE f.turn_id=t.id AND f.attachment_id=a.id)))`;
}

/** A native Slack download returns a file directly to its caller, without a sent message. */
function downloadedConversationFile(sql: SqlClient.SqlClient, shared: boolean) {
  const source = inboundSlackFileSource(
    sql,
    sql`t.bot_id`,
    sql`t.conversation_id`,
    sql`receipt.account_id`,
    sql`call.arguments->>'file_id'`,
  );

  return sql`(a.slack_file_id IS NOT NULL AND (${shared} OR t.id=current_turn.id)
    AND t.conversation_id IS NOT DISTINCT FROM current_turn.conversation_id
    AND t.slack_context_epoch IS NOT DISTINCT FROM current_turn.slack_context_epoch
    AND EXISTS (SELECT 1 FROM bot_tool_calls call JOIN connector_executions receipt ON receipt.id=call.id
      JOIN connector_accounts account ON account.id=receipt.account_id AND account.owner_user_id=a.owner_user_id
      WHERE call.turn_id=t.id AND call.status='completed' AND call.arguments->>'file_id'=a.slack_file_id
        AND receipt.bot_id=t.bot_id AND receipt.tool=${SLACK_DOWNLOAD_ACTION} AND receipt.status='completed'
        AND receipt.result #>> '{canopy_attachment,attachmentId}'=a.id::text AND account.status='connected'
        AND (account.all_bots OR EXISTS (SELECT 1 FROM connector_bot_grants g WHERE g.account_id=account.id AND g.bot_id=t.bot_id))
        AND (t.conversation_id IS NULL OR EXISTS (${source}))))`;
}

/** Listing, forwarding and direct sends resolve the same file references. */
export function availableBotFile(sql: SqlClient.SqlClient, shared: boolean) {
  return sql`((${publishedBotFile(sql)}) OR ${downloadedConversationFile(sql, shared)})`;
}

export function sharedBotFiles(sql: SqlClient.SqlClient, owner: string, turn: BotTurn, ids: readonly string[]) {
  return Effect.gen(function* () {
    const access = yield* botMemoryAccess(sql, owner, turn);

    const scopedHistory = sql`${Boolean(access.conversationId)}
      AND t.conversation_id=current_turn.conversation_id
      AND t.slack_context_epoch IS NOT DISTINCT FROM current_turn.slack_context_epoch
      AND t.routine_id IS NOT DISTINCT FROM current_turn.routine_id
      AND t.exchange_id IS NULL AND t.reply_to_bot_id IS NULL AND t.remote_recipient_ref IS NULL`;

    const rows = yield* sql<AttachmentRow>`SELECT a.* FROM attachments a JOIN bot_turns t ON t.id=a.bot_turn_id
      JOIN bot_turns current_turn ON current_turn.id=${turn.id}::uuid AND current_turn.bot_id=t.bot_id
      WHERE a.id=ANY(${ids}::uuid[]) AND a.owner_user_id=${owner}::uuid
        AND a.bot_id=${turn.bot_id}::uuid AND a.bot_id=t.bot_id AND a.thread_id IS NULL
        AND ${botFileTurns(sql, access.messagingTurn, scopedHistory)} AND ${availableBotFile(sql, access.messagingTurn)}
      FOR SHARE OF a`;

    const files = new Map(rows.map((row) => [row.id, row]));
    const ordered: AttachmentRow[] = [];

    for (const id of ids) {
      const file = files.get(id.toLowerCase());

      if (!file) return yield* Effect.fail(new Invalid("This file is unavailable in the current conversation."));
      ordered.push(file);
    }

    return ordered;
  });
}

export function copySharedBotFile(ctx: ToolContext, id: string, limits: AttachmentLimits) {
  if (!isUuid(id)) throw new Invalid("Choose a Canopy attachment ID from this conversation.");

  return ctx.core[coreState].actions.run(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const [file] = yield* sharedBotFiles(sql, ctx.options.userId, ctx.turn, [id]);

      if (!file) return yield* Effect.fail(new Invalid("This file is unavailable in the current conversation."));

      if (Number(file.size_bytes) > Math.min(limits.maxFileBytes, limits.maxMessageBytes))
        return yield* Effect.fail(new Invalid("This file exceeds the attachment size limit. Choose a smaller file."));

      return yield* copyBotFile(sql, file);
    }),
  );
}

/** A new attachment references the same immutable blobs. Explicit bot messages bind it directly to their turn. */
export function copyBotFile(sql: SqlClient.SqlClient, file: AttachmentRow, turn?: Pick<BotTurn, "id" | "bot_id">) {
  return sql<AttachmentRow>`INSERT INTO attachments
    (id,owner_user_id,sha256,thumb_sha256,name,mime_type,kind,size_bytes,width,height,duration_ms,bot_id,bot_turn_id)
    SELECT ${Bun.randomUUIDv7()}::uuid,owner_user_id,sha256,thumb_sha256,name,mime_type,kind,size_bytes,width,height,duration_ms,
      ${turn?.bot_id ?? null}::uuid,${turn?.id ?? null}::uuid
    FROM attachments WHERE id=${file.id}::uuid AND bot_id=${file.bot_id}::uuid AND owner_user_id=${file.owner_user_id}::uuid
    RETURNING *`.pipe(
    Effect.flatMap(([copy]) =>
      copy ? Effect.succeed(copy) : Effect.fail(new Invalid("This file is unavailable in the current conversation.")),
    ),
  );
}
