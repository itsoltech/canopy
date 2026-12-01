import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import type { BotTurn, ModelMessage } from "./types.ts";
import { availableBotFile } from "../core/bot-share-file.ts";
import { botSourceFileAvailable } from "../messengers/store-inbound-files.ts";
import { sharedBotTurn } from "./shared-origin.ts";
import { modelInput, storedMentions } from "./mentions.ts";
import type { MessageRow } from "./store-views.ts";

type HistoryTurn = Pick<BotTurn, "id" | "bot_id" | "handoff_configuration">;

type SharedEntry = Pick<
  MessageRow,
  "id" | "sender_id" | "text" | "mentions" | "quotes" | "attachments" | "reactions" | "created_at"
> & {
  turn_id: string;
  owner_message: boolean;
  source: NonNullable<ModelMessage["source"]>;
};

/** Queued inputs wait their turn. A steer belongs to its receiving turn even if a different source queued first. */
function historyEntries(sql: SqlClient.SqlClient, turn: HistoryTurn) {
  return sql`WITH eligible AS MATERIALIZED (
    SELECT t.id,t.bot_id,t.input,t.created_at,t.finished_at,t.client_request_id,t.conversation_id,t.slack_context_epoch,
      ${sharedBotTurn(sql)} AS shared
    FROM bot_turns t WHERE t.bot_id=${turn.bot_id}::uuid
      AND (t.id=${turn.id}::uuid OR t.status IN ('completed','interrupted','failed') OR ${Boolean(turn.handoff_configuration)})
  ), messages AS (
    SELECT t.id AS turn_id,m.id,m.created_at,m.seq,
      CASE WHEN m.sender_id='activity' THEN t.bot_id::text ELSE m.sender_id END AS sender_id,
      t.id=${turn.id}::uuid AS current, coalesce(t.finished_at,t.created_at) AS turn_order,
      (m.sender_id='user' AND m.recipient_id=t.bot_id::text AND m.kind='message' AND m.exchange_id IS NULL) AS owner_message,
      CASE WHEN m.message_key='input' THEN t.input ELSE m.text END AS text,m.mentions,m.quotes,
      CASE WHEN m.attachments='[]'::jsonb THEN m.attachments
        WHEN m.sender_id='activity' AND starts_with(m.message_key,'activity:post:') THEN (
          SELECT coalesce(jsonb_agg(file ORDER BY ordinal),'[]'::jsonb)
          FROM jsonb_array_elements(m.attachments) WITH ORDINALITY AS receipt(file,ordinal)
          JOIN attachments a ON a.id::text=file->>'id' AND a.bot_id=m.bot_id
          JOIN eligible t ON t.id=a.bot_turn_id AND t.bot_id=a.bot_id AND t.shared
          JOIN eligible current_turn ON current_turn.id=${turn.id}::uuid
          WHERE ${availableBotFile(sql, true)})
        WHEN t.conversation_id IS NULL THEN m.attachments
        ELSE (SELECT coalesce(jsonb_agg(file ORDER BY ordinal),'[]'::jsonb)
          FROM jsonb_array_elements(m.attachments) WITH ORDINALITY AS historical(file,ordinal)
          JOIN attachments a ON a.id::text=file->>'id' AND a.bot_id=t.bot_id
          WHERE ${botSourceFileAvailable(sql)}) END AS attachments,m.reactions,
      jsonb_strip_nulls(jsonb_build_object('provider',coalesce(a.provider,'canopy'),
        'sender',CASE WHEN m.sender_id IN (t.bot_id::text,'activity') THEN 'bot' ELSE m.sender_id END,
        'destination',coalesce(m.messenger_label, CASE WHEN m.message_key='answer' AND t.conversation_id IS NOT NULL
          AND EXISTS (SELECT 1 FROM bot_turns notice WHERE notice.bot_id=t.bot_id AND notice.client_request_id='messenger-notify:' || t.id::text)
          THEN 'Canopy owner' END),
        'account_id',a.id,'channel_id',c.channel_id,'thread_id',c.thread_id,'conversation_id',c.id)) AS source
    FROM eligible t JOIN bot_messages m ON m.turn_id=t.id AND m.bot_id=t.bot_id
    LEFT JOIN bot_channel_conversations c ON c.id=t.conversation_id
    LEFT JOIN bot_channel_routes r ON r.id=c.route_id AND r.bot_id=t.bot_id
    LEFT JOIN messenger_accounts a ON a.id=r.account_id
    WHERE (t.id<>${turn.id}::uuid OR m.message_key='input' OR starts_with(m.message_key,'steer:'))
      AND (m.sender_id NOT IN ('self','activity') OR
        (m.sender_id='activity' AND starts_with(m.message_key,'activity:post:') AND m.messenger_label IS NOT NULL))
      AND (t.shared OR (t.conversation_id IS NULL AND m.sender_id=t.bot_id::text AND m.recipient_id='user'
        AND (starts_with(m.message_key,'user:') OR (m.message_key='notify' AND t.client_request_id NOT IN (
          SELECT 'messenger-notify:' || source.id::text FROM eligible source WHERE source.shared
        )))
      ))
    UNION ALL
    SELECT t.id,r.id,r.created_at,0,'user',false,coalesce(t.finished_at,t.created_at),false,r.input,
      '[]'::jsonb,'[]'::jsonb,'[]'::jsonb,'{}'::text[], '{"provider":"canopy","sender":"reaction"}'::jsonb
    FROM bot_turns r JOIN eligible t ON t.id=coalesce(r.steer_target_id,r.id)
    WHERE r.bot_id=${turn.bot_id}::uuid AND r.reaction_input AND r.status='completed'
      AND (r.steer_target_id IS NULL OR t.shared)
  )`;
}

export function sharedHistoryReferences(sql: SqlClient.SqlClient, turn: HistoryTurn) {
  return sql<{ turnId: string; attachments: { id: string }[] }>`${historyEntries(sql, turn)}
    SELECT turn_id AS "turnId", coalesce(jsonb_agg(DISTINCT jsonb_build_object('id',file->>'id'))
      FILTER (WHERE file IS NOT NULL), '[]'::jsonb) AS attachments
    FROM messages LEFT JOIN LATERAL jsonb_array_elements(attachments) file ON true
    WHERE turn_id<>${turn.id}::uuid GROUP BY turn_order,turn_id ORDER BY turn_order,turn_id`;
}

export function sharedBotHistory(sql: SqlClient.SqlClient, turn: HistoryTurn, ownerMessageIds: boolean, last?: number) {
  const recent =
    last === undefined
      ? sql`messages`
      : sql`(
    SELECT * FROM messages ORDER BY current DESC,turn_order DESC,turn_id DESC,created_at DESC,seq DESC LIMIT ${last}
  ) recent`;

  return sql<SharedEntry>`${historyEntries(sql, turn)}
    SELECT * FROM ${recent} ORDER BY current,turn_order,turn_id,created_at,seq`.pipe(
    Effect.map((rows): ModelMessage[] =>
      rows.map((r) => ({
        role: r.sender_id === turn.bot_id ? "assistant" : "user",
        text: modelInput(r.text, storedMentions(r.mentions), r.quotes),
        source: r.source,
        turnId: r.turn_id,
        messageId: r.id,
        attachments: r.attachments,
        ...(r.owner_message && r.reactions.length > 0 && { botReactions: r.reactions }),
        ...(ownerMessageIds && r.owner_message && { ownerMessage: true }),
        createdAt: new Date(r.created_at).toISOString(),
      })),
    ),
  );
}
