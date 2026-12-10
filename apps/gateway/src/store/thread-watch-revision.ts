import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { isSqlite } from "./storage-sql.ts";

interface Revision {
  id: string;
  epoch: string;
  revision: string;
  relevant: string;
  count: string;
  broad: boolean;
}

/** One owner journal scan serves the batch. Each watch folds changes to itself,
 * its fork ancestry and shared metadata. A missing revision makes the caller
 * revalidate the whole window, even if the remaining changes look unrelated. */
function revisions(ids: string) {
  return `WITH RECURSIVE clock AS MATERIALIZED (
  SELECT epoch,revision FROM computer_thread_clock WHERE owner_user_id=$1
),changes AS MATERIALIZED (
  SELECT j.revision,j.thread_id,j.entity_kind FROM computer_thread_changes j CROSS JOIN clock c
  WHERE j.owner_user_id=$1 AND j.revision>CAST($3 AS BIGINT) AND j.revision<=c.revision
),latest AS MATERIALIZED (
  SELECT thread_id,max(revision) AS own_revision,
    max(revision) FILTER (WHERE entity_kind IS DISTINCT FROM 'thread_controls') AS revision
  FROM changes GROUP BY thread_id
),watched AS MATERIALIZED (
  SELECT t.id,c.epoch,c.revision FROM threads t CROSS JOIN clock c
  WHERE t.owner_user_id=$1 AND ${ids}
),chain(watched_id,thread_id) AS (
  SELECT id,id FROM watched WHERE revision<>CAST($3 AS BIGINT)
  UNION SELECT c.watched_id,t.fork_source_thread_id FROM chain c JOIN threads t ON t.id=c.thread_id
  JOIN turns ft ON ft.id=t.fork_after_turn_id WHERE t.owner_user_id=$1
),summary AS (
  SELECT count(*) AS n,count(*) FILTER (WHERE entity_kind IS DISTINCT FROM 'thread_controls') AS non_controls FROM changes
)
SELECT w.id,w.epoch,CAST(w.revision AS TEXT) AS revision,CAST(summary.n AS TEXT) AS count,
  CAST(coalesce((SELECT max(CASE WHEN l.thread_id=w.id THEN l.own_revision ELSE l.revision END)
    FROM latest l WHERE l.thread_id IS NULL OR l.thread_id IN
      (SELECT c.thread_id FROM chain c WHERE c.watched_id=w.id)),0) AS TEXT) AS relevant,
  CASE WHEN summary.non_controls=0 THEN false ELSE EXISTS (SELECT 1 FROM chain c JOIN turns u ON u.thread_id=c.thread_id
    WHERE c.watched_id=w.id AND (u.agent_call_id IS NOT NULL OR u.interaction_request_id IS NOT NULL
      OR u.schedule_id IS NOT NULL OR u.bot_call_id IS NOT NULL OR u.trigger='background_task'))
    OR EXISTS (SELECT 1 FROM agent_bus_calls a WHERE a.source_thread_id=w.id) END AS broad
FROM watched w CROSS JOIN summary`;
}

export const threadWatchRevision = revisions("t.id=ANY($2::uuid[])");
const sqliteThreadWatchRevision = revisions("t.id IN (SELECT value FROM json_each($2))");

export function readWatchRevisions(sql: SqlClient.SqlClient, owner: string, ids: readonly string[], after: bigint) {
  if (!isSqlite(sql)) return sql.unsafe<Revision>(threadWatchRevision, [owner, ids, after.toString()]);

  return sql
    .unsafe<Omit<Revision, "broad"> & { broad: number }>(sqliteThreadWatchRevision, [
      owner,
      JSON.stringify(ids),
      after.toString(),
    ])
    .pipe(Effect.map((rows) => rows.map((row) => ({ ...row, broad: row.broad === 1 }))));
}
