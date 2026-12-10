import { isSqlite, uuidSet } from "./storage-sql.ts";
import { Effect } from "effect";
import type { SqlClient, Statement } from "effect/sql";

/** A rewind fork owns its native prefix. Undo returns to the source generation, possibly another Undo. */
export function visibleBinding(sql: SqlClient.SqlClient, threadId: string | Statement.Fragment) {
  return sql`WITH RECURSIVE generation(id) AS (
    SELECT provider_binding_id FROM threads WHERE id=${threadId}
    UNION
    SELECT ${isSqlite(sql) ? sql`nullif(r.source_binding->>'generation','')` : sql`nullif(r.source_binding->>'generation','')::uuid`} FROM generation g JOIN thread_rewinds r
      ON r.thread_id=${threadId} AND r.command_id=g.id AND r.status='restored'
  )
  SELECT s.id,s.through_seq,s.context_after_seq,s.native,
    (s.context_delivered AND receipt.rewind_id IS NULL) AS context_delivered
    FROM generation g JOIN thread_provider_switches s ON s.id=g.id AND s.thread_id=${threadId} AND s.state='completed'
    JOIN turns switching ON switching.id=s.id AND switching.rewind_id IS NULL
    LEFT JOIN turns receipt ON receipt.id=s.context_turn_id`;
}

/** A move carries the active native session. Its first handoff must have reached that session before export. */
export function pendingHandoffMove(sql: SqlClient.SqlClient, owner: string, family: readonly string[]) {
  return sql`SELECT 1 FROM threads member WHERE member.id IN (${uuidSet(sql, family)})
    AND member.owner_user_id=${owner} AND member.provider_binding_id IS NOT NULL
    AND EXISTS (SELECT 1 FROM (${visibleBinding(sql, sql`member.id`)}) active WHERE NOT context_delivered) LIMIT 1`.pipe(
    Effect.map((rows) =>
      rows.length ? "Send a message on the selected agent to deliver the thread's history before moving." : "",
    ),
  );
}
