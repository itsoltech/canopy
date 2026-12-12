import { create, equals } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { noticePreview } from "@canopy/domain";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";

const State = ui.ReleaseEvidenceState;

// Only locally authoritative, owner-visible project threads. Never follow a move, a mirror or a fork.
const sources = (sql: SqlClient.SqlClient, owner: string) => sql`
  SELECT t.id, t.title, t.status, t.project_id, p.name, t.rewind_pending_id, t.transfer_pending_id
    FROM threads t
    JOIN projects p ON p.id=t.project_id AND p.owner_user_id=t.owner_user_id
    JOIN workers w ON w.id=t.worker_id AND (w.owner_user_id IS NULL OR w.owner_user_id=t.owner_user_id)
   WHERE t.owner_user_id=${owner} AND p.kind='project' AND p.archived_at IS NULL
     AND t.runtime='worker' AND t.memory_audience='' AND t.status<>'archived'
     AND t.archived_at IS NULL AND t.deleted_at IS NULL AND t.moved_to IS NULL
     AND w.revoked_at IS NULL AND w.archived_at IS NULL`;

export function availableSource(owner: string, projectId: string, threadId: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql`SELECT id FROM (${sources(sql, owner)}) WHERE id=${threadId} AND project_id=${projectId}`;

    return rows.length > 0;
  });
}

interface ConditionRow {
  id: string;
  requirement: string;
  blocker: string;
  project_id: string | null;
  name: string | null;
  thread_id: string | null;
  title: string | null;
  thread_blocker: string;
  pinned: number;
  selected_turn: string | null;
  selected_item: string | null;
  selected_last: string | null;
  selected_text: string | null;
  selected_time: string | null;
  latest_turn: string | null;
  latest_item: string | null;
  latest_last: string | null;
  latest_text: string | null;
  latest_time: string | null;
}

function result(row: ConditionRow, kind: "selected" | "latest") {
  const turnId = row[`${kind}_turn`];
  const itemId = row[`${kind}_item`];
  const last = row[`${kind}_last`];
  const text = row[`${kind}_text`];

  if (!turnId || !itemId || !last || !text?.trim()) return;

  return create(ui.ReleaseResultSchema, {
    ref: { turnId, itemId, lastSeq: BigInt(last) },
    completedAt: row[`${kind}_time`] ?? "",
    preview: noticePreview(text, 300),
  });
}

function condition(row: ConditionRow) {
  const { id, requirement, blocker } = row;

  if (!row.thread_id || !row.project_id)
    return create(ui.ReleaseConditionSchema, { id, requirement, blocker, state: State.UNAVAILABLE });

  const evidence = result(row, "selected");
  const latest = row.thread_blocker ? undefined : result(row, "latest");
  const current = evidence && latest && equals(ui.ReleaseResultSchema, evidence, latest);
  let state = State.MISSING;

  if (row.pinned) {
    if (!evidence) state = State.UNAVAILABLE;
    else state = current ? State.CURRENT : State.STALE;
  }

  return create(ui.ReleaseConditionSchema, {
    id,
    requirement,
    blocker,
    state,
    projectId: row.project_id,
    projectName: row.name ?? "",
    threadId: row.thread_id,
    threadTitle: row.title ?? "",
    threadBlocker: row.thread_blocker,
    evidence,
    candidate: current ? undefined : latest,
  });
}

// Read the exact pinned answer and the last answer of the latest visible turn independently.
// An empty, failed or unfinished last turn cannot fall back to an older successful turn.
export function readReadiness(owner: string, releaseId: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const rows = yield* sql<ConditionRow>`
      SELECT c.id, c.requirement, c.blocker, t.id AS thread_id, t.title, t.project_id, t.name,
        c.turn_id IS NOT NULL AS pinned,
        CASE
          WHEN t.rewind_pending_id IS NOT NULL THEN 'Editing thread history'
          WHEN t.transfer_pending_id IS NOT NULL THEN 'Moving thread'
          WHEN t.status='waiting_input' OR EXISTS (
            SELECT 1 FROM interaction_requests i WHERE i.thread_id=t.id AND i.status='pending'
          ) THEN 'Waiting for input'
          WHEN t.status IN ('creating','running') OR EXISTS (
            SELECT 1 FROM turns q WHERE q.thread_id=t.id AND q.rewind_id IS NULL AND q.status IN ('queued','running')
          ) OR EXISTS (
            SELECT 1 FROM turn_steers s WHERE s.thread_id=t.id AND s.status IN ('pending','accepted')
          ) THEN 'Work in progress'
          WHEN t.status='failed' OR u.status='failed' THEN 'Last turn failed'
          WHEN t.status='interrupted' OR u.status IN ('interrupted','cancelled') THEN 'Last turn stopped'
          ELSE ''
        END AS thread_blocker,
        e.turn_id AS selected_turn, e.item_id AS selected_item, old.completed_at AS selected_time,
        CAST(e.last_seq AS TEXT) AS selected_last,
        substr(e.content->'agentMessage'->>'text',1,2000) AS selected_text,
        a.turn_id AS latest_turn, a.item_id AS latest_item, u.completed_at AS latest_time,
        CAST(a.last_seq AS TEXT) AS latest_last,
        substr(a.content->'agentMessage'->>'text',1,2000) AS latest_text
      FROM release_conditions c
      LEFT JOIN (${sources(sql, owner)} AND t.id IN (
        SELECT thread_id FROM release_conditions WHERE owner_user_id=${owner} AND release_id=${releaseId}
      )) t ON c.source_deleted=0 AND t.id=c.thread_id AND t.project_id=c.project_id
      LEFT JOIN turns old ON old.thread_id=t.id AND old.id=c.turn_id AND c.evidence_deleted=0
        AND old.status='completed' AND old.rewind_id IS NULL AND old.withdrawn IS NULL
      LEFT JOIN thread_items e ON e.thread_id=t.id AND e.turn_id=old.id AND e.item_id=c.item_id
        AND e.last_seq=c.evidence_seq AND e.parent_item_id IS NULL AND e.status='completed' AND e.type='agent_message'
      LEFT JOIN turns u ON u.thread_id=t.id AND u.id=(
        SELECT q.id FROM turns q WHERE q.thread_id=t.id AND q.rewind_id IS NULL AND q.withdrawn IS NULL
          ORDER BY q.ordinal DESC LIMIT 1)
      LEFT JOIN thread_items a ON a.thread_id=t.id AND a.turn_id=u.id AND u.status='completed'
        AND a.item_id=(SELECT m.item_id FROM thread_items m WHERE m.thread_id=t.id AND m.turn_id=u.id
          AND m.parent_item_id IS NULL AND m.type IN ('agent_message','user_message') ORDER BY m.first_seq DESC LIMIT 1)
        AND a.type='agent_message' AND a.status='completed'
        AND coalesce(a.content->'agentMessage'->>'phase','') IN ('','final_answer')
        AND NOT EXISTS (SELECT 1 FROM turn_steers s WHERE s.thread_id=t.id AND s.turn_id=u.id
          AND s.status='delivered' AND (s.delivered_seq>a.first_seq
            OR CAST(s.input->>'admittedAfterSeq' AS INTEGER)>=a.first_seq))
      WHERE c.owner_user_id=${owner} AND c.release_id=${releaseId} ORDER BY c.id`;

    const conditions = rows.map(condition);
    const readyCount = conditions.filter((c) => c.state === State.CURRENT && !c.blocker && !c.threadBlocker).length;

    return { conditions, readyCount };
  });
}
