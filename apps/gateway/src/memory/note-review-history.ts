import { createHash } from "node:crypto";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { ownerModule } from "../store/module-access.ts";
import { sensitiveReflectionText } from "./reflection-prompt.ts";

interface HistoryRef {
  note_id: string;
  history_turn_id?: string | null;
}

interface Message {
  note_id: string;
  thread_id: string;
  turn_id: string;
  item_id: string;
  title: string;
  archived: boolean;
  author: "owner" | "agent" | "subagent";
  at: string;
  text: string;
  relation: "original" | "delegation" | "later";
}

// Reconstruct the same provenance chain for discovery, admission, display and approval.
// A retained archive still has a timeline. Never traverse a fork prefix or a remote delegation.
function anchors(sql: SqlClient.SqlClient, owner: string, refs: readonly HistoryRef[]) {
  const keys = refs.map(({ note_id, history_turn_id }) => [note_id, history_turn_id]);

  return sql`origin AS MATERIALIZED (
    SELECT DISTINCT n.id AS note_id,n.source_id AS thread_id,n.source_turn_id AS turn_id,
      sc.project_id,sc.worker_id,t.spawned_by_call_id,t.parent_thread_id,j.value->>1 AS requested
    FROM json_each(${JSON.stringify(keys)}) j
    CROSS JOIN agent_memory_notes n ON n.id=j.value->>0 AND n.owner_user_id=${owner} AND n.source_kind='thread'
    JOIN agent_memory_scopes sc ON sc.owner_user_id=n.owner_user_id AND sc.scope_key=n.scope_key
    JOIN projects p ON p.id=sc.project_id AND p.owner_user_id=n.owner_user_id
    JOIN threads t ON t.id=n.source_id AND t.project_id=p.id AND t.owner_user_id=n.owner_user_id
    JOIN turns u ON u.id=n.source_turn_id AND u.thread_id=t.id
    WHERE p.kind='project' AND p.archived_at IS NULL AND NOT p.config_deleted AND ${ownerModule(sql, owner, "threads")}
      AND EXISTS(SELECT 1 FROM memory_note_reviews WHERE owner_user_id=${owner} AND enabled AND thread_history)
      AND ${eligible(sql, "sc")}
  ), delegations AS (
    SELECT o.note_id,c.source_thread_id,c.source_turn_id,c.target_thread_id,c.target_turn_id
    FROM origin o JOIN agent_bus_calls c ON c.source_thread_id=o.thread_id
    JOIN threads child ON child.id=c.target_thread_id AND child.parent_thread_id=o.thread_id
    WHERE c.status='completed' AND c.tool IN ('spawn_thread','send_message')
      AND (c.source_turn_id=o.turn_id OR c.notified_turn_id=o.turn_id OR EXISTS(
        SELECT 1 FROM turn_steers s WHERE s.id=c.notified_steer_id AND s.thread_id=o.thread_id
          AND s.turn_id=o.turn_id AND s.notification_call_id=c.id AND s.status='delivered'))
    UNION SELECT o.note_id,c.source_thread_id,c.source_turn_id,c.target_thread_id,c.target_turn_id FROM origin o
      JOIN agent_bus_calls c ON c.id=o.spawned_by_call_id AND c.target_thread_id=o.thread_id
        AND c.source_thread_id=o.parent_thread_id AND c.status='completed' AND c.tool='spawn_thread'
  ), links AS (
    SELECT note_id,thread_id,turn_id,turn_id AS peer FROM origin
    UNION SELECT note_id,target_thread_id,target_turn_id,source_turn_id FROM delegations
    UNION SELECT note_id,source_thread_id,source_turn_id,target_turn_id FROM delegations
  ), endpoints AS MATERIALIZED (
    SELECT o.note_id,o.turn_id AS original_turn,o.requested,o.project_id,o.worker_id,
      t.id AS thread_id,t.title,t.kind,t.archived_at,u.id AS anchor,u.ordinal,l.peer
    FROM origin o JOIN links l ON o.note_id=l.note_id
    JOIN threads t ON t.id=l.thread_id AND t.owner_user_id=${owner} AND t.project_id=o.project_id
    JOIN turns u ON u.thread_id=t.id AND u.id=l.turn_id
    WHERE ${eligible(sql, "o")}
  ), anchors AS MATERIALIZED (
    -- An inaccessible delegation cannot link a notification to an earlier turn on either side.
    SELECT DISTINCT e.note_id,e.original_turn,e.requested,e.project_id,e.worker_id,
      e.thread_id,e.title,e.kind,e.archived_at,e.anchor,e.ordinal
    FROM endpoints e WHERE e.anchor=e.original_turn OR EXISTS (
      SELECT 1 FROM endpoints p WHERE p.note_id=e.note_id AND p.anchor=e.peer AND p.peer=e.anchor)
  )`;
}

function eligible(sql: SqlClient.SqlClient, scope: "sc" | "o" | "a") {
  const worker = sql.literal(scope + ".worker_id");

  return sql`t.memory_audience='' AND t.deleted_at IS NULL AND t.purged_at IS NULL AND t.moved_to IS NULL
    AND t.rewind_pending_id IS NULL AND t.transfer_pending_id IS NULL
    AND NOT EXISTS(SELECT 1 FROM thread_imports x WHERE x.thread_id=t.id)
    AND u.status='completed' AND u.rewind_id IS NULL AND u.withdrawn IS NULL AND u.completed_at IS NOT NULL
    AND u.trigger NOT IN ('import','advisor_review','linked_agent','bot')
    AND NOT EXISTS(SELECT 1 FROM turns sw WHERE sw.thread_id=t.id AND sw.ordinal>=u.ordinal
      AND sw.worktree_switch_source_cwd IS NOT NULL AND EXISTS (SELECT 1 FROM agent_bus_calls c
        WHERE c.source_thread_id=t.id AND c.source_turn_id=sw.id AND c.tool='switch_worktree'
          AND c.status='completed' AND c.result->>'project_id' IS NOT NULL))
    AND (${worker} IS NULL OR (t.worker_id=${worker} AND NOT EXISTS (
      SELECT 1 FROM thread_transfers_committed_family f JOIN thread_transfers x ON x.id=f.id
      WHERE f.value=t.id AND x.created_at>=u.queued_at)))`;
}

// No prompt expansion, tool payloads, private reasoning, attachments or machine-generated user messages.
function messages(sql: SqlClient.SqlClient) {
  return sql`inputs AS (
    SELECT a.*,u.queued_at AS at,'' AS item_id,u.input FROM selected a JOIN turns u ON u.id=a.turn_id
      WHERE u.trigger='user' AND u.author_user_id=a.owner
    UNION ALL SELECT a.*,s.created_at,i.item_id,s.input FROM selected a
      CROSS JOIN thread_items i ON i.thread_id=a.thread_id AND i.turn_id=a.turn_id
      JOIN turn_steers s ON s.id=i.content->>'$.userMessage.clientId' AND s.turn_id=a.turn_id AND s.thread_id=a.thread_id
      WHERE i.type='user_message' AND i.parent_item_id IS NULL AND i.status='completed'
        AND s.status='delivered' AND s.delivered_seq IS NOT NULL AND s.author_user_id=a.owner
  ), messages AS (
    SELECT note_id,thread_id,turn_id,item_id,title,archived,relation,at,'owner' AS author,
      CASE WHEN json_type(input,'$.message')='text' THEN input->>'message'
        WHEN json_type(input,'$.text')='text' AND NOT EXISTS(SELECT 1 FROM json_each(input)
          WHERE key NOT IN ('humanAuthored','text','admittedAfterSeq')) THEN input->>'text' END AS text
      FROM inputs WHERE json_type(input,'$.humanAuthored')='true' AND NOT EXISTS(SELECT 1 FROM json_each(input)
        WHERE key IN ('shellCommand','shellInputId','shellResult','sourceKind','sender','note'))
    UNION ALL SELECT a.note_id,a.thread_id,a.turn_id,i.item_id,a.title,a.archived,a.relation,a.completed_at,
      CASE WHEN a.kind='side' THEN 'subagent' ELSE 'agent' END,i.content->>'$.agentMessage.text'
      FROM selected a CROSS JOIN thread_items i ON i.thread_id=a.thread_id AND i.item_id=(
        SELECT m.item_id FROM thread_items m WHERE m.thread_id=a.thread_id AND m.turn_id=a.turn_id
          AND m.type='agent_message' AND m.status='completed' AND m.parent_item_id IS NULL
          AND coalesce(m.content->>'$.agentMessage.phase','') IN ('','final_answer')
        ORDER BY m.first_seq DESC LIMIT 1)
      WHERE json_type(i.content,'$.agentMessage.text')='text'
  )`;
}

export function historyMessages(sql: SqlClient.SqlClient, owner: string, refs: readonly HistoryRef[]) {
  // Resolve a stored citation directly even after it leaves the recent window.
  return sql<Message>`WITH ${anchors(sql, owner, refs)}, candidates AS (
    SELECT a.*,j.value AS turn_id FROM anchors a CROSS JOIN json_each(CASE WHEN a.requested IS NOT NULL
      THEN json_array(a.requested) ELSE json_insert((SELECT json_group_array(id) FROM (
        SELECT id FROM turns WHERE thread_id=a.thread_id AND ordinal>a.ordinal AND status='completed'
          AND rewind_id IS NULL AND withdrawn IS NULL ORDER BY ordinal DESC LIMIT 5)), '$[#]', a.anchor) END) j
  ), selected AS MATERIALIZED (
    SELECT a.note_id,a.thread_id,a.turn_id,a.title,a.kind,a.archived_at IS NOT NULL AS archived,
      CASE WHEN a.turn_id=a.original_turn THEN 'original' WHEN max(a.turn_id=a.anchor) THEN 'delegation' ELSE 'later' END AS relation,
      u.completed_at,t.owner_user_id AS owner
    FROM candidates a CROSS JOIN turns u ON u.id=a.turn_id AND u.thread_id=a.thread_id AND u.ordinal>=a.ordinal
    JOIN threads t ON t.id=a.thread_id WHERE ${eligible(sql, "a")}
    GROUP BY a.note_id,a.thread_id,a.turn_id
  ), ${messages(sql)}
  SELECT * FROM messages WHERE octet_length(text) BETWEEN 1 AND 16000
  ORDER BY at DESC,turn_id,item_id`.pipe(
    Effect.map((rows) =>
      rows.flatMap((row) => {
        if (!row.text.trim() || sensitiveReflectionText(row.text) || /^\s*\[canopy\]/i.test(row.text)) return [];
        const key = [row.note_id, row.thread_id, row.turn_id, row.item_id, row.author, row.at, row.relation, row.text];
        const hash = createHash("sha256").update(JSON.stringify(key)).digest("hex");

        return [{ ...row, hash }];
      }),
    ),
  );
}

export type HistoryMessage = Effect.Success<ReturnType<typeof historyMessages>>[number];

export function currentHistory(sql: SqlClient.SqlClient, owner: string, expected: HistoryMessage[]) {
  if (!expected.length) return Effect.succeed(true);
  const refs = expected.map(({ note_id, turn_id }) => ({ note_id, history_turn_id: turn_id }));

  return historyMessages(sql, owner, refs).pipe(
    Effect.map((rows) => {
      const hashes = new Set(rows.map((row) => row.hash));

      return expected.every((row) => hashes.has(row.hash));
    }),
  );
}
