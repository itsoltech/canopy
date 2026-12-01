import { Invalid } from "../store/errors.ts";
import { sharedBotTurn } from "../bots/shared-origin.ts";
import { Effect } from "effect";
import type { SqlClient, Statement } from "effect/sql";
import { activeConversationSource, appliedChannelAuthors, currentChannelEpoch } from "./conversation-source.ts";

export { activeConversationSource, currentChannelEpoch };

/** Recheck a subscription before a delayed callback or another external action. */
export function activeConversation(sql: SqlClient.SqlClient, botId: string, conversationId: string) {
  return sql`SELECT c.id ${activeConversationSource(sql, botId, conversationId)}`.pipe(
    Effect.map((rows) => rows.length > 0),
  );
}

/** Scope external connector downloads to files from Slack messages admitted to this conversation. */
export function inboundSlackFileSource(
  sql: SqlClient.SqlClient,
  botId: string | Statement.Fragment,
  conversationId: string | Statement.Fragment,
  connectorAccountId: string | Statement.Fragment,
  fileId: string | Statement.Fragment,
) {
  return sql`SELECT c.id ${activeConversationSource(sql, botId, conversationId)}
    AND a.connector_account_id=${connectorAccountId}::uuid AND EXISTS(
      SELECT 1 FROM bot_channel_messages m WHERE m.conversation_id=c.id AND NOT m.deleted
        AND m.author_id=ANY(r.user_ids) AND ${fileId}=ANY(m.slack_file_ids)
    )`;
}

export function allowedInboundSlackFile(
  sql: SqlClient.SqlClient,
  botId: string,
  conversationId: string,
  connectorAccountId: string,
  fileId: string,
) {
  return inboundSlackFileSource(sql, botId, conversationId, connectorAccountId, fileId).pipe(
    Effect.map((rows) => rows.length > 0),
  );
}

/** Human inputs and their delegated follow-ups retain their verified original authors at delivery. */
export function channelTurnAuthors(sql: SqlClient.SqlClient) {
  return sql`CASE WHEN starts_with(t.client_request_id,'messenger:') THEN ${appliedChannelAuthors(sql)}
    WHEN t.routine_id IS NULL AND t.reply_to_bot_id IS NULL AND t.exchange_id IS NULL AND t.remote_recipient_ref IS NULL
      AND split_part(t.client_request_id, ':', 1) IN ('thread','thread-question','thread-message','report','question')
      THEN ${sharedBotTurn(sql)}
    ELSE true END`;
}

export function channelTurnSource(sql: SqlClient.SqlClient, turnId: string | Statement.Fragment) {
  return sql`SELECT c.id FROM bot_turns t CROSS JOIN LATERAL (SELECT c.id ${activeConversationSource(sql, sql`t.bot_id`, sql`t.conversation_id`)}
    AND ${currentChannelEpoch(sql)} AND ${channelTurnAuthors(sql)}) c WHERE t.id=${turnId}::uuid`;
}

export function activeChannelTurn(sql: SqlClient.SqlClient, turnId: string) {
  return channelTurnSource(sql, turnId).pipe(Effect.map((rows) => rows.length > 0));
}

/** Serialize the last admission check with source changes before a dispatch or external write. */
export function lockChannelAccount(sql: SqlClient.SqlClient, conversationId: string | Statement.Fragment) {
  return sql`SELECT a.id FROM bot_channel_conversations c JOIN bot_channel_routes r ON r.id=c.route_id
    JOIN messenger_accounts a ON a.id=r.account_id WHERE c.id=${conversationId}::uuid FOR SHARE OF a`;
}

/** Delegated work cannot become a fresh source after the original channel scope has changed. */
export function admitChannelContinuation(
  sql: SqlClient.SqlClient,
  botId: string,
  conversationId: string,
  epoch: string | bigint | null | undefined,
) {
  return Effect.gen(function* () {
    yield* lockChannelAccount(sql, conversationId);

    const source = yield* sql`SELECT 1 ${activeConversationSource(sql, botId, conversationId)}
      AND ${epoch?.toString() ?? null}::bigint IS NOT DISTINCT FROM (
        SELECT s.epoch FROM slack_channel_contexts s WHERE s.route_id=c.route_id AND s.channel_id=c.channel_id)`;

    if (!source.length) return yield* Effect.fail(new Invalid("Messenger subscription is no longer active"));
  });
}
