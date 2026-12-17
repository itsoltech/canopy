import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { databaseNow, rowLock } from "./storage-sql.ts";

export interface StartRecoveryLink {
  epoch: bigint;
  journalId: string;
  cold: boolean;
}

export interface StartCandidate {
  id: string;
  thread_id: string;
  command_id: string;
  status: "pending" | "delivered" | "completed";
  acked: string;
}

export interface StartRecovery extends StartRecoveryLink {
  candidate: StartCandidate;
  through: bigint;
}

// A redelivery doesn't change delivered_epoch. Only consider expired commands that
// were already ineligible for redelivery when this connection was registered.
function eligibleStart(sql: SqlClient.SqlClient, cold: boolean) {
  return sql`c.kind='startTurn' AND c.status IN ('pending','delivered','completed')
    AND c.worker_id=t.worker_id AND c.thread_id=t.id AND c.turn_id=u.id
    AND ((${cold} AND u.provider='codex' AND c.status='completed'
          AND c.delivered_epoch<w.epoch AND c.completed_at<w.connected_at)
      OR (c.status IN ('pending','delivered') AND c.expires_at<=w.connected_at AND c.expires_at<=${databaseNow(sql)}
          AND (c.delivered_epoch IS NULL OR c.delivered_epoch<w.epoch)
          AND (${cold} OR (c.status='pending' AND c.delivered_epoch=0))))`;
}

export function recoveryStarts(sql: SqlClient.SqlClient, workerId: string, link: StartRecoveryLink) {
  return sql<StartCandidate>`
    SELECT u.id,u.thread_id,c.id AS command_id,c.status,CAST(coalesce(j.acked_seq,0) AS TEXT) AS acked
    FROM threads t JOIN turns u ON u.thread_id=t.id JOIN worker_connections w ON w.worker_id=t.worker_id
    JOIN worker_commands c ON c.turn_id=u.id
    LEFT JOIN worker_journal_cursors j ON j.worker_id=w.worker_id AND j.thread_id=t.id AND j.journal_id=${link.journalId}
    WHERE t.worker_id=${workerId} AND w.epoch=${link.epoch} AND t.runtime='worker'
      AND u.status='queued' AND u.started_at IS NULL AND u.rewind_id IS NULL AND ${eligibleStart(sql, link.cold)}`;
}

/** Inside endLostTurns' transaction. Replay may have ended the turn, advanced the
 * queue or replaced the worker connection since we took the Hello snapshot. */
export function claimStart(sql: SqlClient.SqlClient, workerId: string, start: StartRecovery) {
  return Effect.gen(function* () {
    const { candidate, epoch, cold, journalId, through } = start;

    const [row] = yield* sql<{ unsent: boolean; status: string }>`
      -- A start in the old process's replay can be its last event. A newer start wins.
      SELECT u.status, CASE WHEN c.status='pending' AND c.delivered_epoch=0 THEN u.started_at IS NULL
        AND u.provider_turn_ref IS NULL
        AND NOT EXISTS (SELECT 1 FROM worker_commands prior WHERE prior.turn_id=u.id AND prior.kind='startTurn'
          AND prior.id<>c.id AND prior.delivered_epoch IS DISTINCT FROM 0)
        AND NOT EXISTS (SELECT 1 FROM thread_events e WHERE e.thread_id=t.id AND e.turn_id=u.id AND e.origin='worker')
      ELSE FALSE END AS unsent
      FROM threads t JOIN turns u ON u.thread_id=t.id JOIN worker_connections w ON w.worker_id=t.worker_id
      JOIN worker_commands c ON c.id=${candidate.command_id}
      LEFT JOIN worker_journal_cursors j ON j.worker_id=w.worker_id AND j.thread_id=t.id AND j.journal_id=${journalId}
      WHERE t.id=${candidate.thread_id} AND t.worker_id=${workerId} AND w.epoch=${epoch}
        AND t.runtime='worker' AND t.archived_at IS NULL AND t.deleted_at IS NULL
        AND t.rewind_pending_id IS NULL AND t.transfer_pending_id IS NULL AND t.moved_to IS NULL
        AND u.id=${candidate.id} AND u.rewind_id IS NULL AND u.withdrawn IS NULL
        AND coalesce(j.acked_seq,0)>=${through}
        AND (u.status<>'running' OR (${cold} AND j.acked_seq=${through} AND ${through}>0))
        AND c.status=${candidate.status} AND ${eligibleStart(sql, cold)}
        AND NOT EXISTS (SELECT 1 FROM turns r WHERE r.thread_id=t.id AND r.status='running' AND r.id<>u.id)
        ${rowLock(sql, sql`FOR UPDATE OF t,c`)}`;

    if (!row || (!cold && !row.unsent)) return;

    if (candidate.status !== "completed") {
      yield* sql`UPDATE worker_commands SET status='expired',completed_at=${databaseNow(sql)}
        WHERE id=${candidate.command_id} AND status=${candidate.status}`;
    }

    if (row.status !== "queued" && row.status !== "running") return;

    // Keep the original queued input and ordinal. Normal admission checks quota,
    // permissions and provider selection again before creating another command.
    return row.status === "queued" && row.unsent ? "requeue" : "interrupt";
  });
}
