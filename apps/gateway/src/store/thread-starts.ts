import type { SqlClient, Statement } from "effect/sql";
import type { ThreadRow } from "./rows.ts";

/** Preserve the creation edge for provenance and bus permissions. */
export const DETACHED_FROM_SOURCE = "coalesce(CAST(t.settings->>'detachedFromSource' AS BOOLEAN),false)";

export function canDetachFromSource(row: ThreadRow) {
  return (
    row.kind === "main" &&
    !row.remote_parent_ref &&
    row.origin !== "agent" &&
    Boolean(row.started_automatically || row.started_by_thread_id || row.origin === "schedule" || row.schedule_id)
  );
}

// A later message, watch or fork is never a creation edge. Both the list and the
// archive walk verify the target of the completed call against the creation turn.
const INDEPENDENT = "t.creation_request_id LIKE 'agent:%' AND t.kind='main' AND t.remote_parent_ref IS NULL";

const LOCAL_START = `u.thread_id=t.id AND u.ordinal=1 AND u.trigger='agent_bus'
  AND c.id=u.agent_call_id AND c.tool='start_thread' AND c.status='completed'
  AND c.target_thread_id=t.id AND c.target_turn_id=u.id`;

export const LOCAL_START_SOURCE = `SELECT c.source_thread_id FROM turns u
  JOIN agent_bus_calls c ON c.id=u.agent_call_id WHERE ${LOCAL_START}`;

// A linked sender was qualified from the authenticated peer and actor on admission.
// It is a display reference only. Lifecycle writes stay in the owning database.
export const STARTED_BY_THREAD = `CASE WHEN ${INDEPENDENT} THEN (
  SELECT CASE WHEN u.trigger='linked_agent' AND u.input->>'sourceKind'='task'
    THEN u.input->'sender'->>'threadId'
    WHEN u.trigger='agent_bus' THEN (
      SELECT CAST(s.id AS TEXT) FROM agent_bus_calls c JOIN threads s ON s.id=c.source_thread_id
      WHERE ${LOCAL_START} AND s.owner_user_id=t.owner_user_id AND s.deleted_at IS NULL)
  END FROM turns u WHERE u.thread_id=t.id AND u.ordinal=1
) END`;

/** UNION visits each root once. An independently archived branch ends the walk.
 * Reopening follows the recorded archiver, even if the initiating call is gone. */
export function archiveRoots(sql: SqlClient.SqlClient, owner: string, root: Statement.Fragment, archive: boolean) {
  const next = archive
    ? sql`JOIN agent_bus_calls c ON c.source_thread_id=f.id
        JOIN turns u ON u.id=c.target_turn_id
        JOIN threads t ON t.id=c.target_thread_id
        WHERE ${sql.literal(INDEPENDENT)} AND ${sql.literal(LOCAL_START)} AND t.archived_at IS NULL
          AND NOT ${sql.literal(DETACHED_FROM_SOURCE)}`
    : sql`JOIN threads t ON t.archived_by_thread_id=f.id AND t.archived_at=f.archived_at
        WHERE t.kind='main' AND t.archived_at IS NOT NULL AND t.archived_by IN ('user','merge','inactivity')
          AND EXISTS (SELECT 1 FROM projects p WHERE p.id=t.project_id AND p.archived_at IS NULL)`;

  return sql`WITH RECURSIVE family(id, archived_at) AS (
    SELECT id, archived_at FROM threads WHERE id=${root} AND owner_user_id=${owner}
    UNION
    SELECT t.id, t.archived_at FROM family f ${next}
      AND t.owner_user_id=${owner} AND t.deleted_at IS NULL AND t.purged_at IS NULL AND t.moved_to IS NULL
  ) SELECT id FROM family`;
}
