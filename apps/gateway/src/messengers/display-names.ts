import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { storageText } from "../store/event-text.ts";
import { isSqlite, uuidSet } from "../store/storage-sql.ts";
import { activityLabel } from "./bot-activity.ts";
import type { MessengerEvent } from "./types.ts";

// Names are untrusted. Keep the separators in the timeline label under gateway control.
function displayName(value?: string) {
  return activityLabel(storageText(value ?? ""))
    .replaceAll("·", "•")
    .slice(0, 256)
    .trim()
    .toWellFormed();
}

/** The account lease and route have already been checked. Scope nicknames to the routed channel. */
export function saveDisplayNames(sql: SqlClient.SqlClient, owner: string, event: MessengerEvent) {
  return Effect.gen(function* () {
    if (!isSqlite(sql)) return;
    const channel = displayName(event.direct ? event.authorName : event.channelName);
    const author = displayName(event.authorName);

    let changed = false;

    for (const [id, name] of [
      ["", channel],
      [event.authorId, author],
    ] as const) {
      if (!name) continue;

      const rows = yield* sql`INSERT INTO messenger_display_names(account_id,owner_user_id,channel_id,author_id,name)
        VALUES(${event.accountId},${owner},${event.channelId},${id},${name})
        ON CONFLICT(account_id,channel_id,author_id) DO UPDATE SET name=excluded.name
        WHERE name<>excluded.name RETURNING 1`;

      if (rows.length) changed = true;
    }

    // A Slack lookup may finish after dispatch. Republish that turn to clients with a history cursor.
    if (changed)
      yield* sql`INSERT INTO canopy_bot_view_change(owner,bot,kind,entity)
        SELECT DISTINCT r.owner_user_id,r.bot_id,'bot_turns',i.turn_id
        FROM bot_channel_routes r JOIN bot_channel_conversations c ON c.route_id=r.id
        JOIN bot_channel_messages m ON m.conversation_id=c.id AND m.message_id=${event.messageId + ":0"}
        JOIN bot_channel_inputs i ON i.id=m.input_id AND i.conversation_id=c.id AND i.status='applied'
        WHERE r.owner_user_id=${owner} AND r.account_id=${event.accountId} AND c.channel_id=${event.channelId}
          AND m.author_id=${event.authorId}`;
  });
}

interface LabelRow {
  id: string;
  messenger_label?: string | null;
  sender_id: string;
}

interface Source {
  id: string;
  channel: string;
  author: string | null;
  author_name: string | null;
  channel_name: string | null;
  provider: string;
}

function namedLabel(label: string, source: Source) {
  const { author, author_name: name, channel_name: channel } = source;

  const incoming =
    author && name && label.startsWith(author + " · ")
      ? name + " (" + author + ")" + label.slice(author.length)
      : label;

  if (!channel) return incoming;
  const target = source.provider === "telegram" ? channel : "#" + channel.replace(/^#/, "");

  return incoming.replace(/ · (channel|DM) ([^ ]+)(?= · thread [\w.:-]+$|$)/, (match, kind, id) => {
    if (id !== source.channel) return match;

    return " · " + (kind === "DM" ? (author ? "Direct message" : "Direct message to " + channel) : target);
  });
}

/** Resolve one page of owner-visible activity. Never rewrite the journal or the model's destinations.
 * A tool can post to an entirely different account than the turn's own return address. */
export function namedMessengerMessages<T extends LabelRow>(
  sql: SqlClient.SqlClient,
  owner: string,
  bot: string,
  messages: readonly T[],
) {
  return Effect.gen(function* () {
    const ids = messages.flatMap((row) => (row.messenger_label && row.sender_id === "activity" ? [row.id] : []));

    if (!ids.length || !isSqlite(sql)) return messages;

    const sources = yield* sql<Source>`WITH targets AS (
      SELECT m.id,cm.author_id AS author,
        CASE WHEN x.id IS NULL THEN r.account_id ELSE x.arguments->>'account_id' END AS account,
        CASE WHEN x.id IS NULL THEN c.channel_id ELSE x.arguments->>'channel' END AS channel
      FROM bot_messages m JOIN bot_turns t ON t.id=m.turn_id AND t.bot_id=m.bot_id
      JOIN bots b ON b.id=m.bot_id AND b.owner_user_id=${owner}
      LEFT JOIN bot_channel_conversations c ON c.id=t.conversation_id
      LEFT JOIN bot_channel_routes r ON r.id=c.route_id AND r.bot_id=b.id AND r.owner_user_id=b.owner_user_id
      LEFT JOIN bot_channel_messages cm ON cm.conversation_id=c.id AND cm.id=CAST(substr(m.message_key,length('activity:received:')+1) AS INTEGER)
        AND m.message_key='activity:received:'||cm.id
      LEFT JOIN bot_tool_calls x ON x.turn_id=t.id AND x.id=substr(m.message_key,length('activity:post:')+1)
        AND m.message_key='activity:post:'||x.id
      WHERE m.bot_id=${bot} AND m.id IN (${uuidSet(sql, ids)})
        AND (x.id IS NOT NULL OR m.message_key='activity:sent' OR cm.id IS NOT NULL)
    )
    SELECT s.*,a.provider,u.name AS author_name,d.name AS channel_name
    FROM targets s JOIN messenger_accounts a ON a.id=s.account AND a.owner_user_id=${owner}
    LEFT JOIN messenger_display_names u ON u.account_id=a.id AND u.channel_id=s.channel AND u.author_id=s.author
    LEFT JOIN messenger_display_names d ON d.account_id=a.id AND d.channel_id=s.channel AND d.author_id=''
    WHERE u.name IS NOT NULL OR d.name IS NOT NULL`;

    const byId = new Map(sources.map((source) => [source.id, source]));

    return messages.map((row) => {
      const source = byId.get(row.id);

      return source && row.messenger_label ? { ...row, messenger_label: namedLabel(row.messenger_label, source) } : row;
    });
  });
}
