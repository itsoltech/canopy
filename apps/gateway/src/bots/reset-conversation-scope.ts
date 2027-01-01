import type { SqlClient, Statement } from "effect/sql";
import { isSqlite } from "./storage.ts";

/** After an owner reset, historical grants and transcripts use the same conversation boundary. */
export function resetConversationScope(sql: SqlClient.SqlClient, target: Statement.Fragment) {
  return isSqlite(sql)
    ? sql`((SELECT history_generation FROM bots WHERE id=t.bot_id)='' OR t.conversation_id IS ${target})`
    : sql`true`;
}

export { resetPrivateMessageFloor } from "../messengers/shared-origin.ts";
