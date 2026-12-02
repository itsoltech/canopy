import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { ownerModule } from "./module-access.ts";
import {
  RECENT_ACTIVITY_EVENTS,
  readActivityMessages,
  readActivityTools,
  readActivityUsage,
} from "./plugin-thread-activity-details.ts";

type ThreadScope = { kind: "current"; threadId: string } | { kind: "project"; projectId: string } | { kind: "gateway" };

export type ActivityScope = ThreadScope | { kind: "current"; botId: string };

interface ActivityRow {
  thread_id: string;
  parent_thread_id: string | null;
  item_id: string | null;
  parent_item_id: string | null;
  kind: string;
  state: string;
  activity_at: string;
  name: string | null;
}

interface ThreadActivityCandidate {
  actor: ui.PluginActivityActor;
  activityAt: string;
  scope: ThreadScope;
  threadId: string;
  nativeItemId: string | null;
}

// Native harness IDs are only unique within a thread. Local side threads have their own UUID.
const nativeActorId = (threadId: string, itemId: string) => `${threadId}:${itemId}`;

function threadScope(sql: SqlClient.SqlClient, owner: string, scope: ThreadScope) {
  switch (scope.kind) {
    case "current":
      return sql`AND t.root_thread_id = (
        SELECT root_thread_id FROM threads
        WHERE id = ${scope.threadId} AND owner_user_id = ${owner} AND deleted_at IS NULL AND moved_to IS NULL
      )`;
    case "project":
      return sql`AND t.project_id = ${scope.projectId} AND EXISTS (
        SELECT 1 FROM projects p WHERE p.id = t.project_id AND p.owner_user_id = ${owner} AND p.config_deleted = 0
      )`;
    case "gateway":
      return sql``;
  }
}

function stateOfThread(sql: SqlClient.SqlClient) {
  return sql`CASE
    WHEN t.status = 'archived' THEN 'completed'
    WHEN EXISTS (SELECT 1 FROM interaction_requests q
      WHERE q.thread_id = t.id AND q.status = 'pending' AND q.kind = 'permission') THEN 'approval'
    WHEN t.status = 'waiting_input' OR EXISTS (SELECT 1 FROM interaction_requests q
      WHERE q.thread_id = t.id AND q.status = 'pending' AND q.kind IN ('question', 'elicitation')) THEN 'answer'
    WHEN t.status IN ('running', 'creating') THEN 'working'
    WHEN t.status = 'failed' THEN 'failed'
    ELSE CASE (SELECT status FROM turns WHERE thread_id = t.id AND rewind_id IS NULL ORDER BY ordinal DESC LIMIT 1)
      WHEN 'completed' THEN 'completed'
      WHEN 'failed' THEN 'failed'
      ELSE 'idle'
    END
  END`;
}

// An open native task can keep working after the parent turn ends. Discover it even when its
// parent falls out of the recent thread set. Read terminal items only within recent event windows.
export function threadActivityCandidates(sql: SqlClient.SqlClient, owner: string, scope: ThreadScope, limit: number) {
  const active = sql`state IN ('working', 'approval', 'answer') DESC`;

  return Effect.map(
    sql<ActivityRow>`WITH scoped AS MATERIALIZED (
      SELECT t.id, t.parent_thread_id, t.kind, t.updated_at, t.last_seq, ${stateOfThread(sql)} AS state
      FROM threads t WHERE t.owner_user_id = ${owner} AND t.deleted_at IS NULL AND t.moved_to IS NULL
        AND ${ownerModule(sql, owner, "threads")} ${threadScope(sql, owner, scope)}
    ), recent_threads AS MATERIALIZED (
      SELECT * FROM scoped ORDER BY ${active}, updated_at DESC, id LIMIT ${limit}
    ), natives AS (
      SELECT t.id AS thread_id, i.item_id, i.parent_item_id, 'working' AS state,
        coalesce(e.recorded_at, t.updated_at) AS activity_at
      FROM scoped t
      JOIN thread_items i ON i.thread_id = t.id AND i.type = 'subagent' AND i.status = 'in_progress'
      LEFT JOIN thread_events e ON e.thread_id = i.thread_id AND e.seq = i.last_seq
      LEFT JOIN turns u ON u.id = i.turn_id
      WHERE u.rewind_id IS NULL
      UNION ALL
      SELECT t.id, i.item_id, i.parent_item_id,
        CASE i.status WHEN 'completed' THEN 'completed' ELSE 'failed' END, e.recorded_at
      FROM recent_threads t
      CROSS JOIN thread_events e ON e.thread_id = t.id AND e.seq > max(0, t.last_seq - ${RECENT_ACTIVITY_EVENTS})
      CROSS JOIN thread_items i ON i.thread_id = e.thread_id AND i.item_id = e.item_id
        AND i.last_seq = e.seq AND i.type = 'subagent' AND i.status IN ('completed', 'failed', 'declined', 'interrupted')
      LEFT JOIN turns u ON u.id = i.turn_id
      WHERE u.rewind_id IS NULL
    ), candidates AS MATERIALIZED (
      SELECT id AS thread_id, parent_thread_id, NULL AS item_id, NULL AS parent_item_id,
        CASE kind WHEN 'side' THEN 'subagent' ELSE 'agent' END AS kind, state, updated_at AS activity_at
      FROM recent_threads
      UNION ALL
      SELECT thread_id, NULL, item_id, parent_item_id, 'subagent', state, activity_at FROM natives
    ), ranked AS MATERIALIZED (
      SELECT * FROM candidates ORDER BY ${active}, activity_at DESC, thread_id, item_id LIMIT ${limit}
    )
    SELECT r.thread_id, r.parent_thread_id, r.item_id, p.item_id AS parent_item_id, r.kind, r.state, r.activity_at,
      substr(i.content -> 'subagent' ->> 'agentType', 1, 128) AS name
    FROM ranked r
    LEFT JOIN thread_items i ON i.thread_id = r.thread_id AND i.item_id = r.item_id
    LEFT JOIN thread_items p ON p.thread_id = r.thread_id AND p.item_id = r.parent_item_id AND p.type = 'subagent'`,
    (rows) =>
      rows.map((row): ThreadActivityCandidate => {
        const { thread_id: threadId, item_id: nativeItemId, parent_item_id: parentItemId } = row;

        return {
          actor: create(ui.PluginActivityActorSchema, {
            id: nativeItemId ? nativeActorId(threadId, nativeItemId) : threadId,
            parentId: parentItemId
              ? nativeActorId(threadId, parentItemId)
              : nativeItemId
                ? threadId
                : (row.parent_thread_id ?? ""),
            kind: row.kind,
            state: row.state,
            name: row.name ?? "",
          }),
          scope,
          threadId,
          nativeItemId,
          activityAt: row.activity_at,
        };
      }),
  );
}

export function threadActivityDetails(
  sql: SqlClient.SqlClient,
  owner: string,
  candidate: ThreadActivityCandidate,
  fields: ReadonlySet<string>,
) {
  return Effect.gen(function* () {
    const { actor, threadId, scope, nativeItemId: itemId } = candidate;

    if (fields.has("tools")) actor.tools = yield* readActivityTools(sql, owner, threadId, itemId);

    if (fields.has("messageText")) {
      const localScope = sql`${ownerModule(sql, owner, "threads")} ${threadScope(sql, owner, scope)}`;
      actor.messages = yield* readActivityMessages(sql, owner, threadId, itemId, localScope);
    } else if (fields.has("messages")) {
      actor.messages = yield* readActivityMessages(sql, owner, threadId, itemId);
    }

    if (fields.has("usage") && !itemId) actor.usage = yield* readActivityUsage(sql, owner, threadId);

    return actor;
  });
}
