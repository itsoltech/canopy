import type { SqlClient, Statement } from "effect/sql";
import { isSqlite } from "./storage.ts";

/** After an owner reset, historical grants and transcripts use the same conversation boundary. */
export function resetConversationScope(sql: SqlClient.SqlClient, target: Statement.Fragment) {
  return isSqlite(sql)
    ? sql`((SELECT history_generation FROM bots WHERE id=t.bot_id)='' OR t.conversation_id IS ${target})`
    : sql`true`;
}

/** A reset chat starts with its visible summary. Scope the floor to its bot and
 * fail closed if an incomplete transfer lacks the summary row. */
export function resetPrivateMessageFloor(sql: SqlClient.SqlClient, bot: string) {
  return isSqlite(sql)
    ? sql`m.seq >= (SELECT CASE WHEN b.history_generation='' THEN 0 ELSE (
      SELECT s.seq FROM bot_messages s WHERE s.turn_id=b.history_generation AND s.bot_id=b.id AND s.message_key='summary'
    ) END FROM bots b WHERE b.id=${bot})`
    : sql`true`;
}
