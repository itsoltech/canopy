import { arrayValues } from "./sql.ts";
import type { SqlClient, Statement } from "effect/sql";
import { ownerModule } from "../store/module-access.ts";
import { linkedMessengerActive } from "./linked-account.ts";

export function activeConversationSource(
  sql: SqlClient.SqlClient,
  botId: string | Statement.Fragment,
  conversationId: string | Statement.Fragment,
  joins: Statement.Fragment = sql``,
) {
  return sql`FROM bot_channel_conversations c
    JOIN bot_channel_routes r ON r.id=c.route_id JOIN messenger_accounts a ON a.id=r.account_id
    JOIN bots b ON b.id=r.bot_id AND b.owner_user_id=r.owner_user_id AND b.owner_user_id=a.owner_user_id
    ${joins}
    WHERE c.id=${conversationId} AND b.id=${botId} AND b.deleted_at IS NULL
      AND b.archived_at IS NULL AND b.moved_to IS NULL AND r.deleted_at IS NULL AND a.enabled AND a.deleted_at IS NULL
      AND ${linkedMessengerActive(sql)} AND ${ownerModule(sql, sql`b.owner_user_id`, "bots")}
      AND (c.channel_id IN (${arrayValues(sql, sql`r.channel_ids`)}) OR (r.direct_messages AND c.direct))`;
}

/** Use with the turn alias t and conversation alias c. NULL identifies a pre-opt-in conversation. */
export function currentChannelEpoch(sql: SqlClient.SqlClient) {
  return sql`t.slack_context_epoch IS NOT DISTINCT FROM (
    SELECT s.epoch FROM slack_channel_contexts s WHERE s.route_id=c.route_id AND s.channel_id=c.channel_id)`;
}

/** A callback can receive a steer even though its initial input came from a delegated thread. */
export function withdrawnChannelInput(sql: SqlClient.SqlClient, turn: Statement.Fragment) {
  return sql`EXISTS (SELECT 1 FROM bot_channel_inputs i JOIN bot_channel_messages cm
      ON cm.input_id=i.id AND cm.conversation_id=i.conversation_id
    JOIN bot_channel_conversations c ON c.id=i.conversation_id JOIN bot_channel_routes r ON r.id=c.route_id
    WHERE i.turn_id=${turn}.id AND i.status='applied' AND (cm.deleted OR NOT (cm.author_id IN (${arrayValues(sql, sql`r.user_ids`)}))))`;
}

/** Require the original admitted messenger batch as well as every retained steer. Aliases t, c and r. */
export function appliedChannelAuthors(sql: SqlClient.SqlClient) {
  return sql`(NOT c.direct OR r.direct_messages) AND EXISTS (
    SELECT 1 FROM bot_channel_inputs i WHERE i.turn_id=t.id AND i.conversation_id=c.id AND i.status='applied'
      AND t.client_request_id='messenger:' || CAST(i.id AS TEXT)
      AND EXISTS (SELECT 1 FROM bot_channel_messages cm WHERE cm.input_id=i.id AND cm.conversation_id=c.id))
    AND NOT ${withdrawnChannelInput(sql, sql`t`)}`;
}
