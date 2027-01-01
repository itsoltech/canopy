import { postContent, renderPost } from "./post-content.ts";
import { savePost } from "./store-posts.ts";
import { isSqlite, readStrings, confirmedPost, inboundMessageOrder } from "./sql.ts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { attachmentFields, storedBotImage, type AttachmentRow, type StoredAttachment } from "../store/attachments.ts";
import { activityLabel, botActivityEvent } from "./bot-activity.ts";
import { messengerActivityContext } from "./activity-label.ts";
import { messengerLabel, type MessengerProvider } from "./provider.ts";

interface Source {
  bot_id: string;
  account: string;
  provider: MessengerProvider;
  channel: string;
  thread: string;
  direct: boolean;
}

function sourceOf(sql: SqlClient.SqlClient, turnId: string) {
  return sql<Source>`SELECT b.id AS bot_id,a.name AS account,a.provider,c.channel_id AS channel,c.thread_id AS thread,c.direct
    FROM bot_turns t JOIN bot_channel_conversations c ON c.id=t.conversation_id
    JOIN bot_channel_routes r ON r.id=c.route_id AND r.bot_id=t.bot_id
    JOIN messenger_accounts a ON a.id=r.account_id AND a.owner_user_id=r.owner_user_id
    JOIN bots b ON b.id=t.bot_id AND b.owner_user_id=r.owner_user_id
    WHERE t.id=${turnId} AND b.deleted_at IS NULL`.pipe(Effect.map(([row]) => row));
}

const destination = (source: Source) =>
  [
    messengerLabel(source.provider),
    messengerActivityContext(source.account, source.channel, source.thread, source.direct),
  ]
    .filter(Boolean)
    .join(" · ");

export function ownerNoticeLabel(sql: SqlClient.SqlClient, turnId: string) {
  return sourceOf(sql, turnId).pipe(Effect.map((source) => (source ? `Canopy · from ${destination(source)}` : null)));
}

/** Delivery and failure labels refer to the route at the time of the external action. */
export function channelFailure(sql: SqlClient.SqlClient, turnId: string) {
  return Effect.gen(function* () {
    const source = yield* sourceOf(sql, turnId);

    if (!source) return;
    const context = messengerActivityContext(source.account, source.channel, source.thread, source.direct);
    yield* botActivityEvent(
      sql,
      source.bot_id,
      turnId,
      "failed",
      [`Could not finish the ${messengerLabel(source.provider)} request`, context].filter(Boolean).join(" · "),
    );
  });
}

/** Only an acknowledged post or an admitted input gets a timeline row. The transcript
 * and its tool calls are already in model history, so the existing reserved sender is intentional. */
function timelineMessage(
  sql: SqlClient.SqlClient,
  botId: string,
  turnId: string,
  key: string,
  recipient: string,
  label: string,
  text: string,
  attachments: readonly StoredAttachment[] = [],
) {
  return sql`INSERT INTO bot_messages(id,bot_id,turn_id,message_key,sender_id,recipient_id,kind,text,messenger_label,attachments)
    VALUES(${Bun.randomUUIDv7()},${botId},${turnId},${key},'activity',${recipient},'message',${text},${label},${JSON.stringify(attachments)})
    ON CONFLICT(turn_id,message_key) DO NOTHING`;
}

export function sentReply(sql: SqlClient.SqlClient, turnId: string, text: string) {
  return Effect.gen(function* () {
    const source = yield* sourceOf(sql, turnId);

    if (source)
      yield* timelineMessage(
        sql,
        source.bot_id,
        turnId,
        "activity:sent",
        "channel",
        destination(source),
        text || "Attachment",
      );
  });
}

export function inboundActivity(sql: SqlClient.SqlClient, turnId: string, inputId: string) {
  return Effect.gen(function* () {
    const source = yield* sourceOf(sql, turnId);

    if (!source) return;

    // Fragments share an immutable provider message. Show it once when its first fragment reaches the bot.
    const rows = yield* sql<{ id: string; author_id: string; author_name: string | null; body: string }>`
      SELECT CAST(m.id AS TEXT) AS id,m.author_id,m.author_name,
        coalesce((SELECT ${isSqlite(sql) ? sql`group_concat(substr(p.text,instr(p.text,char(10))+1),''` : sql`string_agg(substr(p.text,strpos(p.text,chr(10))+1),''`}
          ORDER BY p.id) FROM bot_channel_messages p WHERE p.conversation_id=m.conversation_id
          AND p.source_message_id=m.source_message_id HAVING count(*)>1), nullif(m.text,''),'Attachment') AS body
      FROM bot_channel_messages m WHERE m.input_id=${inputId} AND m.message_id=m.source_message_id || ':0'
      ORDER BY ${inboundMessageOrder(sql, source.provider)}`;

    for (const row of rows) {
      const name = activityLabel(row.author_name ?? "");
      const actor = name ? `${name} (${activityLabel(row.author_id)})` : activityLabel(row.author_id);
      yield* timelineMessage(
        sql,
        source.bot_id,
        turnId,
        `activity:received:${row.id}`,
        source.bot_id,
        `${actor} · ${destination(source)}`,
        row.body,
      );
    }
  });
}

/** The receipt and the owner timeline must agree on the call and its destination.
 * The turn's own route can be for a different messenger entirely. */
export function confirmedDirectPosts(sql: SqlClient.SqlClient) {
  return sql`SELECT x.id AS call_id,t.id AS turn_id,t.bot_id,b.owner_user_id AS owner,
      a.id AS account_id,a.name AS account,a.provider,
      x.arguments->>'channel' AS channel,coalesce(x.arguments->>'reply_to','') AS thread,
      EXISTS(SELECT 1 FROM bot_channel_routes r CROSS JOIN bot_channel_conversations c
        WHERE c.route_id=r.id AND r.owner_user_id=b.owner_user_id AND r.bot_id=t.bot_id AND r.account_id=a.id
          AND c.channel_id=x.arguments->>'channel' AND c.direct) AS direct,
      x.result->>'message_id' AS message_id,x.arguments->'tasks' AS tasks,
      x.tool->>'sourceSlackReply' AS scoped,coalesce(x.arguments->>'message','') AS body,coalesce(x.arguments->'attachment_ids','[]') AS files
    FROM bot_tool_calls x JOIN bot_turns t ON t.id=x.turn_id JOIN bots b ON b.id=t.bot_id
    JOIN messenger_accounts a ON ${isSqlite(sql) ? sql`a.id` : sql`CAST(a.id AS TEXT)`}=lower(x.arguments->>'account_id')
      AND a.owner_user_id=b.owner_user_id
    WHERE x.status='completed' AND x.tool->>'source'='platform' AND x.tool->>'name'='post_' || a.provider || '_message'
      AND ${confirmedPost(sql, sql`x.result`)}`;
}

/** Read the persisted, gateway-catalogued call. Connector results and unconfirmed writes cannot mint a post. */
export function recordDirectPost(sql: SqlClient.SqlClient, turnId: string, callId: string) {
  return Effect.gen(function* () {
    const [post] = yield* sql<
      Source & {
        body: string;
        owner: string;
        files: string[] | string;
        account_id: string;
        message_id: string | null;
        tasks: string | null;
        scoped: boolean | null;
      }
    >`SELECT * FROM (${confirmedDirectPosts(sql)}) p WHERE p.call_id=${callId} AND p.turn_id=${turnId}`;

    if (!post) return;

    const ids = readStrings(post.files);
    const content = postContent(post.body, post.tasks ? readStrings(post.tasks) : undefined);

    if (post.message_id && !ids.length && !post.scoped)
      yield* savePost(
        sql,
        {
          owner: post.owner,
          accountId: post.account_id,
          channelId: post.channel,
          messageId: post.message_id,
          callId,
          connector: false,
        },
        content,
      );

    const files = ids.length
      ? yield* sql<AttachmentRow>`SELECT ${attachmentFields(sql)} FROM
      ${isSqlite(sql) ? sql`json_each(${JSON.stringify(ids)}) AS file` : sql`unnest(${ids}::uuid[]) WITH ORDINALITY AS file(value,key)`} JOIN attachments a ON a.id=file.value
      WHERE a.owner_user_id=${post.owner} AND a.bot_id=${post.bot_id} ORDER BY file.key`
      : [];

    yield* timelineMessage(
      sql,
      post.bot_id,
      turnId,
      `activity:post:${callId}`,
      "channel",
      destination(post),
      post.body.trim() ? renderPost(content) : "",
      files.map(storedBotImage),
    );
  });
}
