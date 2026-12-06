import { withReadSnapshot } from "@canopy/db/sqlite-client";
import { Effect, Predicate } from "effect";
import { SqlClient, type Statement } from "effect/sql";
import { requireMessagingTurn } from "../messengers/messaging-turn.ts";
import { botSourceFileAvailable } from "../messengers/store-inbound-files.ts";
import { Invalid } from "../store/errors.ts";
import { utf8Prefix } from "../store/provider-history-summary.ts";
import { resetConversationScope, resetPrivateMessageFloor } from "./reset-conversation-scope.ts";
import { sharedBotTurn } from "../messengers/shared-origin.ts";
import { isSqlite, jsonObjectFunction, jsonRows } from "./storage.ts";
import type { BotTurn, ModelMessage } from "./types.ts";

interface ConversationHistoryPage {
  query: string;
  hasAttachments: boolean;
  limit: number;
  before: string | undefined;
  messageId: string | undefined;
  offset: number;
}

interface HistoryMessage {
  id: string;
  turn_id: string;
  role: "user" | "assistant";
  created_at: Date | string;
  text: string;
  text_start: number;
  source: NonNullable<ModelMessage["source"]>;
  attachments: { id: string; name: string; mime_type: string; kind: string; size_bytes: number }[];
}

const TEXT_BYTES = 2048;

/** External callers read their verified conversation and its channel-bound messages. */
function externalMessageScope(sql: SqlClient.SqlClient) {
  return sql`t.conversation_id=head.conversation_id AND
    (m.sender_id='channel' OR (m.sender_id=(t.bot_id || '') AND m.recipient_id='channel'
      AND EXISTS (SELECT 1 FROM messenger_outbound response WHERE response.turn_id=t.id
        AND response.conversation_id=t.conversation_id AND response.status='sent' AND response.text=m.text)))`;
}

/** The current turn is authenticated in this same snapshot. Apply historical source checks before paging. */
function visibleMessages(sql: SqlClient.SqlClient, turn: BotTurn, ownerAccess: boolean) {
  const destination = ownerAccess ? sql`NULL` : sql`head.conversation_id`;

  const summary = isSqlite(sql)
    ? sql`OR (t.conversation_id IS NULL AND m.message_key='summary'
        AND t.id=(SELECT history_generation FROM bots WHERE id=t.bot_id))`
    : sql``;

  return sql`FROM bot_messages m JOIN bot_turns t ON t.id=m.turn_id AND t.bot_id=m.bot_id
    JOIN bot_turns head ON head.id=${turn.id} AND head.bot_id=t.bot_id
    WHERE m.bot_id=${turn.bot_id} AND (t.created_at,t.id)<(head.created_at,head.id)
      AND t.status IN ('completed','interrupted','failed')
      AND NOT EXISTS (SELECT 1 FROM bot_messages input JOIN bot_messages live_input ON live_input.turn_id=head.id
        AND live_input.bot_id=head.bot_id AND live_input.message_key='input'
        WHERE input.turn_id=t.id AND input.bot_id=t.bot_id AND input.message_key='input' AND input.seq>=live_input.seq)
      AND m.sender_id<>'self' AND m.message_key<>'reset-origin'
      AND ((m.sender_id<>'activity' AND (m.kind='message' OR (${destination} IS NULL AND t.conversation_id IS NULL
        AND t.hops>0 AND m.message_key='input' AND m.kind='event')))
        OR (${destination} IS NULL AND m.sender_id='activity' AND substr(m.message_key,1,14)='activity:post:'
          AND m.messenger_label IS NOT NULL))
      AND ${resetConversationScope(sql, destination)}
      AND (t.conversation_id IS NOT NULL OR ${resetPrivateMessageFloor(sql, turn.bot_id)})
      AND (${destination} IS NULL OR (${externalMessageScope(sql)}))
      AND (${sharedBotTurn(sql)} ${summary})`;
}

function findText(sql: SqlClient.SqlClient, query: string) {
  if (!query) return sql`1`;
  // Keep the search position compatible with substr. Unicode lowercasing of İ adds a combining code point.
  const lower = isSqlite(sql) ? sql`canopy_lower` : sql`lower`;
  const fold = (value: Statement.Fragment) => sql`${lower}(replace(${value},'İ','i'))`;

  return isSqlite(sql)
    ? sql`instr(${fold(sql`m.text`)},${fold(sql`${query}`)})`
    : sql`position(${fold(sql`${query}`)} in ${fold(sql`m.text`)})`;
}

function historySource(sql: SqlClient.SqlClient) {
  const metadata = sql`${jsonObjectFunction(sql)}('provider',coalesce(account.provider,'canopy'),
    'sender',CASE WHEN m.sender_id IN ((t.bot_id || ''),'activity') THEN 'bot' ELSE m.sender_id END,
    'destination',m.messenger_label,
    'account_id',account.id,'channel_id',conversation.channel_id,'thread_id',conversation.thread_id,
    'conversation_id',conversation.id)`;

  return isSqlite(sql) ? sql`json_patch('{}',${metadata})` : sql`jsonb_strip_nulls(${metadata})`;
}

function historyAttachments(sql: SqlClient.SqlClient, owner: string, exists = false) {
  const sqlite = isSqlite(sql);

  const files = sqlite
    ? sql`json_each(m.attachments) file`
    : sql`jsonb_array_elements(m.attachments) WITH ORDINALITY AS file(value,key)`;

  const id = sqlite ? sql`CASE file.type WHEN 'object' THEN file.value->>'id' END` : sql`file.value->>'id'`;
  const lookup = sqlite ? sql`a.id=${id} AND (a.id || '')=${id}` : sql`(a.id || '')=${id}`;

  const meta = sql`${jsonObjectFunction(sql)}('id',a.id,'name',a.name,'mime_type',a.mime_type,
    'kind',a.kind,'size_bytes',a.size_bytes)`;

  const list = sqlite
    ? sql`json_group_array(${meta} ORDER BY file.key)`
    : sql`coalesce(jsonb_agg(${meta} ORDER BY file.key),'[]'::jsonb)`;

  return sql`(SELECT ${exists ? sql`1` : list} FROM ${files}
    JOIN attachments a ON ${lookup} AND a.bot_id=t.bot_id AND a.owner_user_id=${owner} AND a.thread_id IS NULL
    WHERE (a.bot_turn_id=t.id OR (t.conversation_id IS NULL AND m.message_key='steer:' || a.bot_turn_id))
      AND ${botSourceFileAvailable(sql)})`;
}

export function readConversationHistory(owner: string, turn: BotTurn, page: ConversationHistoryPage) {
  return SqlClient.SqlClient.use((sql) =>
    withReadSnapshot(
      sql,
      Effect.gen(function* () {
        if (!isSqlite(sql)) yield* sql`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY`;
        const ownerAccess = yield* requireMessagingTurn(sql, owner, turn);
        const visibility = visibleMessages(sql, turn, ownerAccess);
        const position = findText(sql, page.query);
        const files = page.hasAttachments ? sql`AND EXISTS ${historyAttachments(sql, owner, true)}` : sql``;

        const before = page.before
          ? (yield* sql<{ seq: string }>`SELECT CAST(m.seq AS TEXT) AS seq ${visibility}
              AND m.id=${page.before} AND ${position}>0 ${files}`)[0]?.seq
          : undefined;

        if (page.before && !before)
          return yield* Effect.fail(new Invalid("This conversation history page expired. Start again without before."));

        const max = isSqlite(sql) ? sql`max` : sql`greatest`;
        const textStart = page.messageId ? sql`CAST(${page.offset + 1} AS INTEGER)` : sql`${max}(1,${position}-128)`;

        const rows = yield* sql<HistoryMessage>`SELECT m.id,t.id AS turn_id,m.created_at,
          CASE WHEN m.sender_id IN ((t.bot_id || ''),'activity') THEN 'assistant' ELSE 'user' END AS role,
          substr(m.text,matches.text_start,${TEXT_BYTES + 1}) AS text,matches.text_start,
          ${historySource(sql)} AS source,${historyAttachments(sql, owner)} AS attachments
        FROM (
          SELECT m.id,m.seq,${textStart} AS text_start ${visibility}
            ${before ? sql`AND m.seq<CAST(${before} AS BIGINT)` : sql``}
            ${page.messageId ? sql`AND m.id=${page.messageId}` : sql``}
            AND ${position}>0 ${files}
          ORDER BY m.seq DESC LIMIT ${page.limit + 1}
        ) matches JOIN bot_messages m ON m.id=matches.id JOIN bot_turns t ON t.id=m.turn_id
        LEFT JOIN bot_channel_conversations conversation ON conversation.id=t.conversation_id
        LEFT JOIN bot_channel_routes route ON route.id=conversation.route_id AND route.bot_id=t.bot_id
        LEFT JOIN messenger_accounts account ON account.id=route.account_id
        ORDER BY matches.seq DESC`.pipe(jsonRows(sql, "source", "attachments"));

        if (page.messageId && rows.length === 0)
          return yield* Effect.fail(new Invalid("This message is unavailable in the current conversation history."));

        const messages = rows.slice(0, page.limit).map(({ text_start, created_at, text, ...row }) => {
          const excerpt = utf8Prefix(text, TEXT_BYTES);

          return {
            ...row,
            created_at: Predicate.isString(created_at) ? created_at : created_at.toISOString(),
            text: excerpt,
            text_truncated: Number(text_start) > 1 || excerpt !== text,
          };
        });

        const first = messages[0];

        const nextOffset =
          first && page.messageId && first.text !== rows[0]?.text ? page.offset + [...first.text].length : null;

        return { messages, nextOffset, next: rows.length > page.limit ? messages.at(-1)?.id : undefined };
      }),
    ),
  );
}
