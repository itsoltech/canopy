import { checkoutReserved } from "./checkout-commands.ts";
import { isSqlite, uuidSet } from "./storage-sql.ts";
import { turnRows } from "./turn-record.ts";
import type { SqlClient, Statement } from "effect/sql";
import { Effect } from "effect";
import type { TurnRow } from "./rows.ts";

/** A live worker command owns the turn before the worker reports it running. */
export const DISPATCHED = `EXISTS (SELECT 1 FROM worker_commands c WHERE c.turn_id = u.id AND (c.status IN ('pending', 'delivered') OR (c.status='completed' AND c.kind<>'prepareThreadProvider')))`;

/** An explicit target waiting to become the active binding. */
export const PENDING_PROVIDER_SWITCH = `u.status='queued' AND u.rewind_id IS NULL AND u.withdrawn IS NULL
  AND u.provider_switch IS NOT NULL AND NOT EXISTS (SELECT 1 FROM thread_provider_switches s
    WHERE s.id=u.id AND s.state IN ('completed','failed'))`;

/** Once the worker has prepared a session its switch owns the head through the matching StartTurn. */
export const PREPARED_SWITCH = `(u.provider_switch IS NOT NULL AND EXISTS
  (SELECT 1 FROM thread_provider_switches p WHERE p.id=u.id AND p.state='completed'))`;

/** Pair turn IDs and ordinals by index before updating a uniquely ordered queue. */
export function queuePositions(sql: SqlClient.SqlClient, ids: readonly string[], slots: readonly number[]) {
  return isSqlite(sql)
    ? sql`SELECT i.value AS id, slot.value AS ordinal FROM json_each(${JSON.stringify(ids)}) i
        JOIN json_each(${JSON.stringify(slots)}) slot ON slot.key=i.key`
    : sql`SELECT * FROM unnest(${ids}::uuid[], ${slots}::int[]) AS ordered(id,ordinal)`;
}

/** Single-turn broadcasts can use the (id, thread_id) key even in long threads. */
export function selectedTurns(sql: SqlClient.SqlClient, ids?: readonly string[]) {
  if (ids === undefined) return sql`TRUE`;

  if (ids.length === 1) return sql`u.id = ${ids[0]!}`;

  return sql`u.id IN (${uuidSet(sql, ids)})`;
}

/** Reports come from the target turn, while tasks and messages come from the caller.
 * Keep the sender's selection even after the thread changes its defaults or switches profiles. */
export function turnsWithSources(sql: SqlClient.SqlClient, chain?: Statement.Fragment) {
  return sql`SELECT u.*, s.*, su.model AS sender_turn_model, su.effort AS sender_turn_effort,
      (SELECT CAST(i.first_seq AS TEXT) FROM thread_items i
        WHERE i.thread_id=u.thread_id AND i.turn_id=u.id
        ${chain ? sql`AND (c.upto_seq IS NULL OR i.first_seq<=c.upto_seq)` : sql``}
        ORDER BY i.first_seq LIMIT 1) AS first_item_seq,
      su.provider AS sender_turn_provider, su.provider_profile_id AS sender_turn_profile_id,
      ${chain ? sql`` : sql`${sql.literal(DISPATCHED)} AS dispatched,`}
      (SELECT bt.bot_id FROM bot_tool_calls bc JOIN bot_turns bt ON bt.id=bc.turn_id WHERE bc.id=u.bot_call_id) AS bot_id
    FROM ${chain ? sql`(${chain}) c CROSS JOIN` : sql``} turns u JOIN turn_sources s ON s.turn_id=u.id
    LEFT JOIN agent_bus_calls sender_call ON sender_call.id=u.agent_call_id AND s.source_kind IN ('report','task','message')
    LEFT JOIN turns su ON su.thread_id=s.source_thread_id AND su.id=CASE WHEN s.source_kind='report'
      THEN sender_call.target_turn_id ELSE sender_call.source_turn_id END`;
}

/**
 * Only changed turns for mirror deltas; ordinary snapshots keep the complete visible turn list.
 * turn_sources starts from every turn and left-joins optional metadata on unique keys.
 * Joining it by turn ID lets SQLite look up the selected sources without materializing the view.
 */
export const turnsOf = (sql: SqlClient.SqlClient, threadId: string, ids?: readonly string[]) =>
  sql<TurnRow>`${turnsWithSources(sql)} WHERE u.thread_id=${threadId}
      AND ${selectedTurns(sql, ids)}
      AND NOT EXISTS (SELECT 1 FROM computer_moved_threads m WHERE m.ordinal_turn_id=u.id) ORDER BY u.ordinal`.pipe(
    turnRows(sql),
  );

/** Let the worker validate a steer even while its turn_started is still in flight. */
export const steerTarget = (sql: SqlClient.SqlClient, threadId: string) =>
  sql<TurnRow>`SELECT u.* FROM turns u WHERE u.thread_id = ${threadId}
         AND (u.status = 'running' OR (u.status = 'queued' AND EXISTS (SELECT 1 FROM worker_commands cmd WHERE cmd.turn_id=u.id AND cmd.kind='startTurn' AND cmd.status IN ('pending','delivered','completed'))))
       ORDER BY u.ordinal LIMIT 1`.pipe(
    turnRows(sql),
    Effect.map((rows) => rows[0]),
  );

// A pre-existing user message or an automatic wake-up cannot acknowledge a later rejection.
export const policyAdmission = (sql: SqlClient.SqlClient) =>
  !isSqlite(sql)
    ? sql`TRUE`
    : sql`(t.policy_paused_turn_id IS NULL OR
  (u.trigger='user' AND u.author_user_id=t.owner_user_id AND u.input->>'policyResumeOf'=t.policy_paused_turn_id))`;

/** Nothing else starts while a dispatched turn waits for turn_started. */
export const nextTurn = (sql: SqlClient.SqlClient, threadId: string) =>
  sql<TurnRow>`
    SELECT u.* FROM turns u JOIN threads t ON t.id = u.thread_id
     WHERE u.thread_id = ${threadId} AND u.status = 'queued' AND t.provider_thread_id IS NOT NULL AND ${policyAdmission(sql)}
       AND NOT ${checkoutReserved(sql, sql`t.worker_id`, sql`t.cwd`)}
       AND t.status IN ('idle', 'interrupted', 'failed') AND t.deleted_at IS NULL AND t.archived_at IS NULL
       AND t.rewind_pending_id IS NULL AND u.rewind_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM worker_commands c WHERE c.thread_id = t.id
         AND c.kind = 'unloadThread' AND c.status IN ('pending', 'delivered'))
       AND NOT EXISTS (SELECT 1 FROM turns r WHERE r.thread_id = u.thread_id AND r.status = 'running')
       AND NOT EXISTS (SELECT 1 FROM turns u WHERE u.thread_id = t.id AND u.status = 'queued' AND ${sql.literal(DISPATCHED)})
     ORDER BY ${sql.literal(PREPARED_SWITCH)} DESC,u.ordinal LIMIT 1`.pipe(
    turnRows(sql),
    Effect.map((rows) => rows[0]),
  );
