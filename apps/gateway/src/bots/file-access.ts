import type { SqlClient } from "effect/sql";
import { SLACK_DOWNLOAD_ACTION } from "../connectors/slack-download-tool.ts";
import { inboundSlackFileSource } from "../messengers/conversation-access.ts";
import { botSourceFileAvailable } from "../messengers/store-inbound-files.ts";
import { isSqlite } from "./storage.ts";

/** References belong to sent messages or files already admitted to a messenger reply. */
function publishedBotFile(sql: SqlClient.SqlClient) {
  const attached = isSqlite(sql)
    ? sql`json_type(m.attachments)='array' AND EXISTS (SELECT 1 FROM json_each(m.attachments) ref
        WHERE (CASE ref.type WHEN 'object' THEN ref.value->>'id' END)=(a.id || ''))`
    : sql`m.attachments @> jsonb_build_array(jsonb_build_object('id',a.id::text))`;

  return sql`${botSourceFileAvailable(sql)} AND (EXISTS (SELECT 1 FROM bot_messages m WHERE m.turn_id=t.id AND m.bot_id=t.bot_id
      AND substr(m.message_key,1,length('activity:post:'))<>'activity:post:' AND ${attached})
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
        AND receipt.result->'canopy_attachment'->>'attachmentId'=(a.id || '') AND account.status='connected'
        AND (account.all_bots OR EXISTS (SELECT 1 FROM connector_bot_grants g WHERE g.account_id=account.id AND g.bot_id=t.bot_id))
        AND (t.conversation_id IS NULL OR EXISTS (${source}))))`;
}

/** Listing, forwarding and direct sends resolve the same file references. */
export function availableBotFile(sql: SqlClient.SqlClient, shared: boolean) {
  return sql`((${publishedBotFile(sql)}) OR ${downloadedConversationFile(sql, shared)})`;
}
