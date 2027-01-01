import { browserReportTurn } from "./browser-report.ts";
import { vaultSessionTurn } from "./vault-continuation.ts";
import { isSqlite, jsonObjectFunction, jsonRows, messageRows } from "./storage.ts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import type { BotTurn, ModelMessage } from "./types.ts";
import { availableBotFile } from "./store-files.ts";
import { botSourceFileAvailable } from "../messengers/store-inbound-files.ts";
import { resetConversationScope, resetPrivateMessageFloor } from "./reset-conversation-scope.ts";
import { sharedBotTurn } from "../messengers/shared-origin.ts";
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
function historyEntries(sql: SqlClient.SqlClient, turn: HistoryTurn, referencesOnly = false) {
  const files = isSqlite(sql)
    ? {
        rows: sql`json_each(m.attachments) file`,
        id: sql`CASE file.type WHEN 'object' THEN file.value->>'id' END`,
        list: sql`json_group_array(json(file.value) ORDER BY file.key)`,
      }
    : {
        rows: sql`jsonb_array_elements(m.attachments) WITH ORDINALITY AS file(value,ordinal)`,
        id: sql`file.value->>'id'`,
        list: sql`coalesce(jsonb_agg(file.value ORDER BY file.ordinal),'[]'::jsonb)`,
      };

  // UUID columns use NOCASE on SQLite. Seek by primary key, then require the exact published ID.
  const fileMatch = isSqlite(sql) ? sql`a.id=${files.id} AND (a.id || '')=${files.id}` : sql`(a.id || '')=${files.id}`;

  // SQLite otherwise scans every message of the bot for each eligible turn.
  // Unary + keeps the bot equality check and excludes its less selective index.
  const messageBot = isSqlite(sql) ? sql`+m.bot_id` : sql`m.bot_id`;

  const metadata = sql`${jsonObjectFunction(sql)}('provider',coalesce(a.provider,'canopy'),
        'sender',CASE WHEN m.sender_id IN ((t.bot_id || ''),'activity') THEN 'bot' ELSE m.sender_id END,
        'destination',coalesce(m.messenger_label, CASE WHEN m.message_key='answer' AND t.conversation_id IS NOT NULL
          AND EXISTS (SELECT 1 FROM bot_turns notice WHERE notice.bot_id=t.bot_id AND notice.client_request_id='messenger-notify:' || t.id)
          THEN 'Canopy owner' END),
        'account_id',a.id,'channel_id',c.channel_id,'thread_id',c.thread_id,'conversation_id',c.id)`;

  const source = isSqlite(sql) ? sql`json_patch('{}',${metadata})` : sql`jsonb_strip_nulls(${metadata})`;

  const scope = isSqlite(sql)
    ? sql`JOIN bot_turns head ON head.id=${turn.id} AND head.bot_id=t.bot_id
        AND ${resetConversationScope(sql, sql`head.conversation_id`)}`
    : sql``;

  const currentSummary = isSqlite(sql)
    ? sql`OR (t.conversation_id IS NULL AND m.message_key='summary'
          AND t.id=(SELECT history_generation FROM bots WHERE id=t.bot_id))`
    : sql``;

  const messageDetails = referencesOnly
    ? sql``
    : sql`,m.id,m.created_at,m.seq,
      CASE WHEN m.sender_id='activity' THEN (t.bot_id || '') ELSE m.sender_id END AS sender_id,
      t.id=${turn.id} AS current,
      (m.sender_id='user' AND m.recipient_id=(t.bot_id || '') AND m.kind='message' AND m.exchange_id IS NULL) AS owner_message,
      CASE WHEN m.message_key='input' THEN t.input ELSE m.text END AS text,m.mentions,m.quotes,m.reactions,
      ${source} AS source`;

  const reactionDetails = referencesOnly
    ? sql``
    : sql`,r.id,r.created_at,0,'user',false,false,r.input,
      '[]','[]',${isSqlite(sql) ? sql`'[]'` : sql`'{}'::text[]`}, '{"provider":"canopy","sender":"reaction"}'`;

  const sourceJoins = referencesOnly
    ? sql``
    : sql`LEFT JOIN bot_channel_conversations c ON c.id=t.conversation_id
    LEFT JOIN bot_channel_routes r ON r.id=c.route_id AND r.bot_id=t.bot_id
    LEFT JOIN messenger_accounts a ON a.id=r.account_id`;

  return sql`WITH eligible AS MATERIALIZED (
    SELECT t.id,t.bot_id,${referencesOnly ? sql`` : sql`t.input,`}t.created_at,t.finished_at,t.client_request_id,t.conversation_id,t.slack_context_epoch,
      (${sharedBotTurn(sql)} ${isSqlite(sql) ? sql`OR (head.conversation_id IS NULL AND (${vaultSessionTurn(sql)} OR ${browserReportTurn(sql)}))` : sql``}) AS shared
    FROM bot_turns t ${scope} WHERE t.bot_id=${turn.bot_id}
      AND (t.id=${turn.id} OR t.status IN ('completed','interrupted','failed') OR ${Boolean(turn.handoff_configuration)})
  ), messages AS (
    SELECT t.id AS turn_id,coalesce(t.finished_at,t.created_at) AS turn_order,
      CASE WHEN m.attachments='[]' THEN m.attachments
        WHEN m.sender_id='activity' AND substr(m.message_key,1,14)='activity:post:' THEN (
          SELECT ${files.list}
          FROM ${files.rows}
          JOIN attachments a ON ${fileMatch} AND a.bot_id=m.bot_id
          JOIN eligible t ON t.id=a.bot_turn_id AND t.bot_id=a.bot_id AND t.shared
          JOIN eligible current_turn ON current_turn.id=${turn.id}
          WHERE ${availableBotFile(sql, true)})
        WHEN t.conversation_id IS NULL THEN m.attachments
        ELSE (SELECT ${files.list}
          FROM ${files.rows}
          JOIN attachments a ON ${fileMatch} AND a.bot_id=t.bot_id
          WHERE ${botSourceFileAvailable(sql)}) END AS attachments ${messageDetails}
    FROM eligible t JOIN bot_messages m ON m.turn_id=t.id AND ${messageBot}=t.bot_id
    ${sourceJoins}
    WHERE m.message_key<>'reset-origin' AND (t.conversation_id IS NOT NULL OR ${resetPrivateMessageFloor(sql, turn.bot_id)}) AND (t.id<>${turn.id} OR m.message_key='input' OR substr(m.message_key,1,6)='steer:')
      AND (m.sender_id NOT IN ('self','activity') OR
        (m.sender_id='activity' AND substr(m.message_key,1,14)='activity:post:' AND m.messenger_label IS NOT NULL))
      AND (t.shared ${currentSummary} OR (t.conversation_id IS NULL AND m.sender_id=(t.bot_id || '') AND m.recipient_id='user'
        AND (substr(m.message_key,1,5)='user:' OR (m.message_key='notify' AND t.client_request_id NOT IN (
          SELECT 'messenger-notify:' || source.id FROM eligible source WHERE source.shared
        )))
      ))
    UNION ALL
    SELECT t.id,coalesce(t.finished_at,t.created_at),'[]' ${reactionDetails}
    FROM bot_turns r JOIN eligible t ON t.id=coalesce(r.steer_target_id,r.id)
    WHERE r.bot_id=${turn.bot_id} AND r.reaction_input AND r.input<>'' AND r.status='completed'
      AND (r.steer_target_id IS NULL OR t.shared)
  )`;
}

export function sharedHistoryReferences(sql: SqlClient.SqlClient, turn: HistoryTurn) {
  const files = isSqlite(sql)
    ? sql`json_group_array(DISTINCT json_object('id',file.value->>'id')) FILTER (WHERE file.type='object') AS attachments
        FROM messages LEFT JOIN json_each(messages.attachments) file ON true`
    : sql`coalesce(jsonb_agg(DISTINCT jsonb_build_object('id',file->>'id'))
        FILTER (WHERE file IS NOT NULL), '[]'::jsonb) AS attachments
        FROM messages LEFT JOIN LATERAL jsonb_array_elements(messages.attachments) file ON true`;

  return sql<{ turnId: string; attachments: { id: string }[] }>`${historyEntries(sql, turn, true)}
    SELECT turn_id AS "turnId", ${files}
    WHERE turn_id<>${turn.id} GROUP BY turn_order,turn_id ORDER BY turn_order,turn_id`.pipe(
    jsonRows(sql, "attachments"),
  );
}

export function sharedBotHistory(sql: SqlClient.SqlClient, turn: HistoryTurn, ownerMessageIds: boolean, last?: number) {
  const recent =
    last === undefined
      ? sql`messages`
      : sql`(
    SELECT * FROM messages ORDER BY current DESC,turn_order DESC,turn_id DESC,created_at DESC,seq DESC LIMIT ${last}
  ) recent`;

  return sql<SharedEntry>`${historyEntries(sql, turn)}
    SELECT id,turn_id,sender_id,text,mentions,quotes,attachments,reactions,created_at,owner_message,source FROM ${recent} ORDER BY current,turn_order,turn_id,created_at,seq`.pipe(
    messageRows(sql),
    jsonRows(sql, "source"),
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
