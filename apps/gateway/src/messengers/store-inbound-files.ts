import { isSqlite, databaseNow, arrayValues } from "./sql.ts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import type { BotTurn } from "../bots/types.ts";
import { activeConversationSource } from "./conversation-source.ts";
import type { MessengerProvider } from "./provider.ts";
import { MAX_SLACK_MESSAGE_FILES } from "./slack-events.ts";

export interface InboundSlackFile {
  account_id: string;
  provider: MessengerProvider;
  file_id: string;
  source_message_id: string;
  files_enabled: boolean;
}

/** The input must belong to the currently leased turn and still pass its routing and author checks. */
export function inboundSlackTurnFiles(sql: SqlClient.SqlClient, userId: string, turn: BotTurn, fileId?: string) {
  if (!turn.conversation_id) return Effect.succeed<readonly InboundSlackFile[]>([]);

  const filesEnabled = isSqlite(sql)
    ? sql`coalesce(b.configuration->'files','null') NOT IN ('false','"false"')`
    : sql`b.configuration->>'files' IS DISTINCT FROM 'false'`;

  const refs = isSqlite(sql)
    ? sql`json_each(m.slack_file_ids) AS ref`
    : sql`LATERAL unnest(m.slack_file_ids) WITH ORDINALITY AS ref(value,key)`;

  return sql<InboundSlackFile>`WITH source AS (
    SELECT c.id, a.id AS account_id, a.provider, r.user_ids, (${filesEnabled}) AS files_enabled
    ${activeConversationSource(sql, turn.bot_id, turn.conversation_id)} AND b.owner_user_id=${userId}
  ), admitted AS (
    SELECT s.account_id, s.provider, ref.value AS file_id, s.files_enabled, m.id, m.source_message_id, ref.key AS ordinal,
      row_number() OVER (PARTITION BY ref.value ORDER BY m.id, ref.key) AS position
    FROM source s JOIN bot_turns t ON t.conversation_id=s.id AND t.bot_id=${turn.bot_id}
    JOIN bot_channel_inputs i ON i.turn_id=t.id AND i.conversation_id=s.id AND i.status='applied'
    JOIN bot_channel_messages m ON m.input_id=i.id AND m.conversation_id=s.id
    CROSS JOIN ${refs}
    WHERE t.id=${turn.id} AND t.lease_token=${turn.lease_token}
      AND t.status='running' AND t.lease_until>${databaseNow(sql)} AND m.state='consumed' AND NOT m.deleted
      AND m.author_id IN (${arrayValues(sql, sql`s.user_ids`)}) AND (CAST(${fileId ?? null} AS TEXT) IS NULL OR (ref.value=${fileId ?? null} AND s.files_enabled))
  ) SELECT account_id, provider, file_id, source_message_id, files_enabled FROM admitted WHERE position=1
    ORDER BY id, ordinal LIMIT ${MAX_SLACK_MESSAGE_FILES + 1}`.pipe(
    Effect.map((rows) => rows.map((row) => ({ ...row, files_enabled: Boolean(row.files_enabled) }))),
  );
}

/** Imported attachments (a) remain available while a message admitted to their bot turn (t) still shares the file. */
export function botSourceFileAvailable(sql: SqlClient.SqlClient) {
  return sql`(a.slack_file_id IS NULL OR t.conversation_id IS NULL OR EXISTS(
    SELECT 1 FROM bot_channel_inputs i JOIN bot_channel_messages src ON src.input_id=i.id AND src.conversation_id=i.conversation_id
    JOIN bot_channel_conversations c ON c.id=i.conversation_id JOIN bot_channel_routes r ON r.id=c.route_id AND r.bot_id=t.bot_id
    WHERE i.turn_id=t.id AND i.conversation_id=t.conversation_id AND i.status='applied' AND src.state='consumed'
      AND NOT src.deleted AND src.author_id IN (${arrayValues(sql, sql`r.user_ids`)}) AND a.slack_file_id IN (${arrayValues(sql, sql`src.slack_file_ids`)})))`;
}
