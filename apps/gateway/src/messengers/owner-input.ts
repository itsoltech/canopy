import type { SqlClient } from "effect/sql";

/** The t turn and its m input message must both belong to this private owner conversation. */
export function ownerBotInput(sql: SqlClient.SqlClient, historical = false) {
  return sql`t.conversation_id IS NULL AND t.slack_context_epoch IS NULL AND t.routine_id IS NULL
    AND t.handoff_configuration IS NULL AND NOT t.reaction_input
    AND t.reply_to_bot_id IS NULL AND t.exchange_id IS NULL AND t.remote_recipient_ref IS NULL AND t.hops=0
    AND m.bot_id=t.bot_id AND m.recipient_id=CAST(t.bot_id AS TEXT) AND ${historical ? sql`(m.message_key='input' OR (m.message_key='reset-origin' AND t.status IN ('completed','failed','interrupted')))` : sql`m.message_key='input'`}
    AND m.sender_id='user' AND m.kind='message' AND m.exchange_id IS NULL`;
}
