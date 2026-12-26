import { createHash } from "node:crypto";
import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { withReadSnapshot } from "@canopy/db/sqlite-client";
import { Effect, Schema } from "effect";
import type { SqlClient } from "effect/sql";
import { messageTimestamp } from "../sql-values.ts";
import { Invalid, NotFound } from "./errors.ts";
import { movedMessageMatches } from "./project-message-moved.ts";
import { turnVisible } from "./thread-history-sql.ts";
import { isUuid } from "./uuid.ts";

const Cursor = Schema.Struct({ scope: Schema.String, at: Schema.String, key: Schema.String });
const decode = Schema.decodeUnknownSync(Schema.fromJsonString(Cursor));

function page(owner: string, request: ui.SearchProjectMessagesRequest) {
  const project = request.projectId.toLowerCase();
  const phrase = request.query.trim().normalize();

  if (!isUuid(project) || !phrase || Array.from(phrase).length > 256 || phrase.includes("\0")) return;

  const scope = createHash("sha256")
    .update(
      JSON.stringify([owner, project, phrase, request.includeArchived, ...(request.includeAutoresearch ? [true] : [])]),
    )
    .digest("hex");

  let cursor: typeof Cursor.Type | undefined;

  if (request.pageToken) {
    if (request.pageToken.length > 512) return;

    try {
      cursor = decode(Buffer.from(request.pageToken, "base64url").toString());
    } catch {
      return;
    }

    if (
      cursor.scope !== scope ||
      !/^[a-f0-9]{64}$/.test(cursor.key) ||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/.test(cursor.at)
    )
      return;
  }

  return {
    owner,
    project,
    phrase,
    archived: request.includeArchived,
    research: request.includeAutoresearch,
    cursor,
    scope,
    limit: Math.min(request.limit || 20, 50),
  };
}

export type MessagePage = NonNullable<ReturnType<typeof page>>;

export interface MessageRow {
  id: string;
  title: string;
  archived: boolean;
  src: string;
  turn_id: string;
  item_id: string;
  agent: boolean;
  at: string;
  key: string;
  before: string;
  match: string;
  after: string;
}

function destinations(sql: SqlClient.SqlClient, p: MessagePage) {
  return sql`SELECT id,title,archived_at IS NOT NULL AS archived FROM threads
    WHERE owner_user_id=${p.owner} AND project_id=${p.project} AND deleted_at IS NULL
      ${p.research ? sql`` : sql`AND NOT EXISTS (SELECT 1 FROM autoresearch_threads a WHERE a.owner_user_id=${p.owner} AND a.thread_id=threads.id)`}
      AND moved_to IS NULL ${p.archived ? sql`` : sql`AND archived_at IS NULL`}`;
}

/** Read the displayed message, never its expanded prompt, attachment contents, raw event or tool output.
 * The provider may echo a turn's input. Only delivered steers have a distinct user item to navigate to. */
function messages(sql: SqlClient.SqlClient, p: MessagePage) {
  return sql`SELECT s.src,u.id AS turn_id,'' AS item_id,u.rewind_id,u.last_seq AS pos,
      u.trigger IN ('agent_bus','linked_agent') AS agent,u.queued_at AS at,
      CASE WHEN u.trigger='import' THEN u.input->>'text'
        WHEN u.trigger='user' AND u.input->'note' IS NULL AND substr(u.input->>'text',1,8)<>'[canopy]'
          THEN coalesce(u.input->>'message',u.input->>'text')
        ELSE u.input->>'message' END AS body
    FROM sources s CROSS JOIN turns u ON u.thread_id=s.src
    WHERE u.status<>'queued' AND u.withdrawn IS NULL AND u.input->'shellCommand' IS NULL
      AND ((u.trigger='user' AND u.author_user_id=${p.owner} AND u.input->>'humanAuthored' IS NOT 0)
        OR u.trigger IN ('import','agent_bus','linked_agent'))
      AND NOT EXISTS (SELECT 1 FROM computer_moved_threads m WHERE m.thread_id=s.src AND m.ordinal_turn_id=u.id)
    UNION ALL
    SELECT s.src,coalesce(i.turn_id,''),i.item_id,u.rewind_id,i.first_seq,i.type='agent_message' OR st.author_user_id IS NULL,
      coalesce(st.created_at,(SELECT e.occurred_at FROM thread_events e WHERE e.thread_id=s.src AND e.seq=i.last_seq),
        u.completed_at,u.started_at,t.created_at),
      CASE WHEN i.type='agent_message' THEN i.content->'agentMessage'->>'text'
        WHEN st.author_user_id IS NOT NULL AND st.input->'note' IS NULL AND substr(st.input->>'text',1,8)<>'[canopy]'
          THEN coalesce(st.input->>'message',st.input->>'text')
        ELSE st.input->>'message' END
    FROM sources s CROSS JOIN thread_items i ON i.thread_id=s.src JOIN threads t ON t.id=s.src
    LEFT JOIN turns u ON u.id=i.turn_id AND u.thread_id=s.src
    LEFT JOIN turn_steers st ON i.type='user_message' AND st.id=i.content->'userMessage'->>'clientId'
      AND st.thread_id=s.src AND st.turn_id=i.turn_id AND st.status='delivered'
    WHERE i.type IN ('agent_message','user_message') AND i.parent_item_id IS NULL AND (i.turn_id IS NULL OR (u.status<>'queued' AND u.withdrawn IS NULL AND u.trigger<>'advisor_review'))
      AND (i.type='agent_message' OR ((st.author_user_id=${p.owner} OR st.agent_call_id IS NOT NULL OR st.linked_call_id IS NOT NULL)
        AND st.input->'shellCommand' IS NULL
        AND st.input->>'humanAuthored' IS NOT 0))`;
}

/** Each ancestor uses its own fork cutoff. Match a physical message once, then choose a visible
 * destination, preferring its source. Keyset paging uses the physical identity even if that choice changes. */
function localMatches(sql: SqlClient.SqlClient, p: MessagePage) {
  const { cursor } = p;

  return sql<MessageRow>`WITH RECURSIVE destinations AS MATERIALIZED (${destinations(sql, p)}),
    chain(dest,src,upto) AS (
      SELECT id,id,NULL FROM destinations
      UNION ALL SELECT c.dest,parent.id,ft.last_seq FROM chain c JOIN threads t ON t.id=c.src
        JOIN turns ft ON ft.id=t.fork_after_turn_id AND ft.thread_id=t.fork_source_thread_id
        JOIN threads parent ON parent.id=ft.thread_id
        WHERE parent.owner_user_id=${p.owner} AND parent.project_id=${p.project} AND ft.last_seq IS NOT NULL
          ${p.research ? sql`` : sql`AND NOT EXISTS (SELECT 1 FROM autoresearch_threads a WHERE a.owner_user_id=${p.owner} AND a.thread_id=parent.id)`}
    ), sources AS MATERIALIZED (SELECT DISTINCT src FROM chain),
    messages AS NOT MATERIALIZED (${messages(sql, p)}),
    hits AS MATERIALIZED (
      SELECT src,turn_id,item_id,rewind_id,pos,agent,at,
        canopy_sha256(src||':'||turn_id||':'||item_id) AS key,canopy_message_excerpt(body,${p.phrase}) AS excerpt
      FROM messages WHERE excerpt IS NOT NULL
    ), ranked AS (
      SELECT d.*,h.*,row_number() OVER (PARTITION BY h.key ORDER BY d.id=h.src DESC,d.archived,d.id) AS rn
      FROM hits h JOIN chain c ON c.src=h.src JOIN destinations d ON d.id=c.dest
      WHERE ((c.upto IS NULL AND h.rewind_id IS NULL) OR
        (c.upto IS NOT NULL AND h.pos<=c.upto AND ${turnVisible(sql, sql`h.turn_id`, sql`c.upto`)}))
        ${cursor ? sql`AND (h.at,h.key)<(${cursor.at},${cursor.key})` : sql``}
    ) SELECT id,title,archived,src,turn_id,item_id,agent,at,key,
      excerpt->>'before' AS "before",excerpt->>'match' AS "match",excerpt->>'after' AS "after"
      FROM ranked WHERE rn=1 ORDER BY at DESC,key DESC LIMIT ${p.limit + 1}`;
}

export function searchProjectMessages(
  sql: SqlClient.SqlClient,
  owner: string,
  request: ui.SearchProjectMessagesRequest,
) {
  const p = page(owner, request);

  if (!p) return Effect.fail(new Invalid("Invalid project, search phrase or page token."));

  return withReadSnapshot(
    sql,
    Effect.gen(function* () {
      const [project] =
        yield* sql`SELECT id FROM projects WHERE id=${p.project} AND owner_user_id=${owner} AND archived_at IS NULL`;

      if (!project) return yield* Effect.fail(new NotFound("Project not found."));
      const rows = [...(yield* localMatches(sql, p))];
      yield* movedMessageMatches(sql, destinations(sql, p), p, rows);
      const last = rows[p.limit - 1];

      return create(ui.SearchProjectMessagesResponseSchema, {
        matches: rows.slice(0, p.limit).map((row) => ({
          threadId: row.id,
          threadTitle: row.title,
          archived: Boolean(row.archived),
          sourceThreadId: row.src,
          turnId: row.turn_id,
          itemId: row.item_id,
          agent: Boolean(row.agent),
          occurredAt: messageTimestamp(row.at),
          before: row.before,
          match: row.match,
          after: row.after,
        })),
        nextPageToken:
          rows.length > p.limit && last
            ? Buffer.from(JSON.stringify({ scope: p.scope, at: last.at, key: last.key })).toString("base64url")
            : "",
      });
    }),
  );
}
