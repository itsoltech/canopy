import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { ownerModule } from "../store/module-access.ts";
import { linkedMessengerActive } from "./linked-account.ts";
import type { MessengerProvider } from "./provider.ts";
import { arrayValues, inboundMessageOrder, isSqlite, readStrings, slackMessageTime } from "./sql.ts";
import type { ConversationRow, RouteRow } from "./types.ts";

export interface BufferedMessage {
  id: string;
  source_message_id: string;
  author_id: string;
  author_name: string | null;
  text: string;
  slack_file_ids: string[] | string;
  provider_timestamp: string;
  received_at: Date | string;
  input_id: string | null;
  unconfirmed: boolean;
}

// Pick one head per observed Slack channel before the limit. A channel can have many
// open reply roots, including ones whose first messages are still on cooldown.
export function dispatchCandidates(sql: SqlClient.SqlClient, owner: string, now: Date) {
  // CROSS JOIN starts from the sparse queues instead of walking a route's history.
  // Recover a terminal steer before choosing between the channel's buffered roots.
  return sql<{ id: string; kind: "inbound" | "outbound" }>`
    WITH pending(id,recover) AS (
      SELECT id,false FROM bot_channel_conversations WHERE first_received_at IS NOT NULL
      UNION ALL
      SELECT i.conversation_id,true FROM bot_channel_inputs i JOIN bot_turns t ON t.id=i.turn_id
      WHERE i.status='attempted' AND t.status NOT IN ('queued','running','waiting')
    ), eligible AS (
      SELECT c.id,c.first_received_at,c.route_id,c.channel_id,pending.recover,r.user_ids,
        a.provider='slack' AND r.observe AND NOT c.direct AND c.root_author_id IS NOT NULL AS ordered
      FROM pending CROSS JOIN bot_channel_conversations c
      JOIN bot_channel_routes r ON r.id=c.route_id JOIN messenger_accounts a ON a.id=r.account_id
      WHERE c.id=pending.id AND r.owner_user_id=${owner} AND a.owner_user_id=r.owner_user_id AND ${ownerModule(sql, owner, "bots")}
        AND r.deleted_at IS NULL AND a.enabled AND a.deleted_at IS NULL AND ${linkedMessengerActive(sql)}
        AND (c.channel_id IN (${arrayValues(sql, sql`r.channel_ids`)}) OR (r.direct_messages AND c.direct))
    ), ranked AS (
      SELECT id,first_received_at,row_number() OVER (
        PARTITION BY route_id,channel_id,CASE WHEN NOT ordered THEN id END
        ORDER BY recover DESC,CASE WHEN ordered THEN (
          SELECT min(${slackMessageTime(sql, sql`m.source_message_id`)}) FROM bot_channel_messages m
          WHERE m.conversation_id=eligible.id AND m.state='buffered' AND NOT m.deleted
            AND m.author_id IN (${arrayValues(sql, sql`eligible.user_ids`)})
        ) END NULLS FIRST,first_received_at NULLS FIRST,id
      ) AS position FROM eligible
    ), inbound AS (
      SELECT id,first_received_at FROM ranked WHERE position=1 ORDER BY first_received_at NULLS FIRST,id LIMIT 100
    )
    SELECT id,'inbound' AS kind,first_received_at FROM inbound
    UNION ALL
    SELECT a.id,'outbound',NULL FROM messenger_accounts a
    WHERE a.owner_user_id=${owner} AND a.enabled AND a.deleted_at IS NULL
      AND EXISTS(SELECT 1 FROM messenger_outbound o
        WHERE o.account_id=a.id AND o.status='pending' AND o.available_at<=${now})
    ORDER BY first_received_at NULLS FIRST,id`;
}

export type BufferConversation = ConversationRow &
  Pick<RouteRow, "bot_id" | "account_id" | "observe" | "delivery" | "user_ids" | "channel_context"> & {
    root_author_id: string | null;
  };

function observedChannelBlocked(sql: SqlClient.SqlClient, conversation: BufferConversation, active: boolean) {
  // A steer has no activity row until the worker confirms it. Conversely, steering an
  // earlier turn after a different root has queued would jump ahead of that root.
  return sql`SELECT 1 FROM bot_channel_inputs i CROSS JOIN bot_channel_conversations c
    WHERE c.id=i.conversation_id AND i.status='attempted' AND c.route_id=${conversation.route_id} AND c.channel_id=${conversation.channel_id}
      AND c.root_author_id IS NOT NULL
    UNION ALL
    SELECT 1 FROM bot_turns t CROSS JOIN bot_channel_conversations c
    WHERE ${active} AND t.bot_id=${conversation.bot_id} AND t.status IN ('queued','running','waiting')
      AND c.id=t.conversation_id AND c.id<>${conversation.id}
      AND c.route_id=${conversation.route_id} AND c.channel_id=${conversation.channel_id} AND c.root_author_id IS NOT NULL
    LIMIT 1`.pipe(Effect.map((rows) => rows.length > 0));
}

export function bufferedMessages(
  sql: SqlClient.SqlClient,
  conversation: BufferConversation,
  provider: MessengerProvider,
  active: boolean,
) {
  return Effect.gen(function* () {
    const ordered =
      provider === "slack" && conversation.observe && !conversation.direct && conversation.root_author_id !== null;

    if (ordered && (yield* observedChannelBlocked(sql, conversation, active))) return undefined;

    const authors = sql.in(readStrings(conversation.user_ids));

    // Recheck the channel boundary under the account lock. A new callback or an edit
    // may have changed the prefix since the candidates were selected.
    const later = ordered
      ? sql`${slackMessageTime(sql, sql`m.source_message_id`)} > (
          SELECT min(${slackMessageTime(sql, sql`other.source_message_id`)})
          FROM bot_channel_messages other CROSS JOIN bot_channel_conversations c
          WHERE other.state='buffered' AND NOT other.deleted AND other.author_id IN ${authors}
            AND c.id=other.conversation_id
            AND c.route_id=${conversation.route_id} AND c.channel_id=${conversation.channel_id}
            AND c.root_author_id IS NOT NULL AND c.id<>${conversation.id})`
      : sql`false`;

    const rows = yield* sql<BufferedMessage & { later: boolean | null }>`
      SELECT CAST(m.id AS TEXT) AS id,m.source_message_id,m.author_id,m.author_name,m.text,m.slack_file_ids,
        m.provider_timestamp,m.received_at,m.input_id,i.status='unconfirmed' AS unconfirmed,${later} AS later
      FROM bot_channel_messages m LEFT JOIN bot_channel_inputs i ON i.id=m.input_id
      WHERE m.conversation_id=${conversation.id} AND m.state='buffered'
      AND (${provider !== "telegram"} OR m.text<>'' OR ${isSqlite(sql) ? sql`json_array_length(m.slack_file_ids)` : sql`cardinality(m.slack_file_ids)`}>0)
      AND NOT m.deleted AND m.author_id IN ${authors}
      ORDER BY ${inboundMessageOrder(sql, provider)} LIMIT 40`;

    // Only an empty buffer clears its clock. A blocked prefix stays in the queue.
    if (rows[0]?.later) return undefined;

    return rows.filter((row) => !row.later);
  });
}
