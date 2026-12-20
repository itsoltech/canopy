import { createHash } from "node:crypto";
import { create } from "@bufbuild/protobuf";
import { bots } from "@canopy/contracts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { storageText } from "../store/event-text.ts";
import { isSqlite, uuidSet } from "../store/storage-sql.ts";
import { messengerActivityContext } from "./activity-label.ts";
import { messengerLabel, type MessengerProvider } from "./provider.ts";
import { uuidPart } from "./shared-origin.ts";
import { confirmedDirectPosts } from "./store-activity.ts";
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
  provider: MessengerProvider;
  account_id: string;
  thread: string;
  direct: boolean;
  approval_id: string | null;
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

function messengerPost(label: string, source: Source) {
  const { provider, account_id: accountId, channel, thread, direct } = source;

  if (source.author !== null || !channel) return undefined;
  // Only the account's historical display name comes from the immutable label.
  // Read it before replacing the channel ID with a current display name.
  const prefix = messengerLabel(provider) + " · ";
  const suffix = " · " + messengerActivityContext("", channel, thread, direct);
  const account = label.startsWith(prefix) && label.endsWith(suffix) ? label.slice(prefix.length, -suffix.length) : "";
  const address = JSON.stringify([provider, accountId, channel, thread, Boolean(direct)]);

  return create(bots.BotMessengerPostSchema, {
    destinationKey: createHash("sha256").update(address).digest("hex"),
    approvalId: source.approval_id ?? "",
    accountName: activityLabel(account).slice(0, 120).toWellFormed(),
  });
}

/** Join only the requested activity rows. A reply has a confirmed outbox entry.
 * An explicit publication has its own receipt, even on a turn that also sent a reply. */
function activitySources(sql: SqlClient.SqlClient, owner: string, bot: string, ids: string[]) {
  const sqlite = isSqlite(sql);
  const callId = sqlite ? sql`substr(m.message_key,length('activity:post:')+1)` : uuidPart(sql, sql`m.message_key`, 3);

  // Drive SQLite from the page IDs, avoiding a walk through the entire chat on each page.
  return sql<Source>`WITH requested(id) AS (${uuidSet(sql, ids)}), activity AS (
      SELECT m.id,m.bot_id,m.turn_id,m.message_key,m.recipient_id
      FROM requested q CROSS JOIN bot_messages m
      WHERE m.id=q.id AND m.bot_id=${bot} AND m.sender_id='activity' AND m.kind='message'
    ), targets AS (
      SELECT m.id,a.provider,a.id AS account_id,c.channel_id AS channel,c.thread_id AS thread,c.direct,
        cm.author_id AS author,NULL AS approval_id
      FROM activity m JOIN bot_turns t ON t.id=m.turn_id AND t.bot_id=m.bot_id
      JOIN bots b ON b.id=m.bot_id AND b.owner_user_id=${owner}
      JOIN bot_channel_conversations c ON c.id=t.conversation_id
      JOIN bot_channel_routes r ON r.id=c.route_id AND r.bot_id=b.id AND r.owner_user_id=b.owner_user_id
      JOIN messenger_accounts a ON a.id=r.account_id AND a.owner_user_id=r.owner_user_id
      LEFT JOIN bot_channel_messages cm ON cm.conversation_id=c.id AND m.message_key='activity:received:'||cm.id
        AND ${sqlite ? sql`cm.id=CAST(substr(m.message_key,length('activity:received:')+1) AS INTEGER)` : sql`false`}
      LEFT JOIN messenger_outbound o ON m.message_key='activity:sent' AND m.recipient_id='channel'
        AND o.turn_id=m.turn_id AND o.status='sent' AND o.account_id=a.id AND o.conversation_id=c.id
        AND o.channel_id=c.channel_id AND o.thread_id=c.thread_id
      WHERE cm.id IS NOT NULL OR o.id IS NOT NULL
      UNION ALL
      SELECT m.id,p.provider,p.account_id,p.channel,p.thread,p.direct,NULL,approval.id
      FROM activity m JOIN (${confirmedDirectPosts(sql)}) p ON p.call_id=${callId} AND p.turn_id=m.turn_id
        AND m.message_key='activity:post:'||p.call_id AND p.bot_id=m.bot_id AND p.owner=${owner}
      LEFT JOIN bot_approvals approval ON approval.id=p.call_id AND approval.turn_id=p.turn_id
        AND approval.bot_id=p.bot_id AND approval.kind='approval' AND approval.status='approved'
        AND approval.allowed_by_rule->>'id'<>''
        AND approval.allowed_by_rule->>'botId'=CAST(p.bot_id AS TEXT)
        AND approval.allowed_by_rule->>'kind'=p.provider||'_post'
        AND approval.allowed_by_rule->>'targetId'=CAST(p.account_id AS TEXT)
        AND approval.allowed_by_rule->>'toolName'=p.channel
      WHERE m.recipient_id='channel'
    )
    SELECT s.*,${sqlite ? sql`u.name` : sql`NULL`} AS author_name,${sqlite ? sql`d.name` : sql`NULL`} AS channel_name
    FROM targets s
    ${
      sqlite
        ? sql`LEFT JOIN messenger_display_names u ON u.account_id=s.account_id AND u.channel_id=s.channel AND u.author_id=s.author
      LEFT JOIN messenger_display_names d ON d.account_id=s.account_id AND d.channel_id=s.channel AND d.author_id=''`
        : sql``
    }`;
}

/** Resolve one page of owner-visible activity. Never rewrite the journal or the model's destinations. */
export function namedMessengerMessages<T extends LabelRow>(
  sql: SqlClient.SqlClient,
  owner: string,
  bot: string,
  messages: readonly T[],
) {
  return Effect.gen(function* () {
    const ids = messages.flatMap((row) => (row.messenger_label && row.sender_id === "activity" ? [row.id] : []));

    if (!ids.length) return messages;

    const sources = yield* activitySources(sql, owner, bot, ids);
    const byId = new Map(sources.map((source) => [source.id, source]));

    return messages.map((row) => {
      const source = byId.get(row.id);

      if (!source || !row.messenger_label) return row;

      return {
        ...row,
        messenger_label: namedLabel(row.messenger_label, source),
        messenger_post: messengerPost(row.messenger_label, source),
      };
    });
  });
}
