import { ownerBotInput } from "../messengers/owner-input.ts";
import type { SqlClient, Statement } from "effect/sql";
import { databaseNow, isSqlite, secondsFromNow } from "../store/storage-sql.ts";

export { daysFromNow } from "../store/storage-sql.ts";

/** Enrollment expiry is checked against wall time even inside a transaction. */
export function pushWallTime(sql: SqlClient.SqlClient, seconds = 0) {
  if (isSqlite(sql)) return seconds ? secondsFromNow(sql, seconds) : databaseNow(sql);

  return seconds ? sql`clock_timestamp() + make_interval(secs => ${seconds})` : sql`clock_timestamp()`;
}

export function dismissalThrottleEnd(sql: SqlClient.SqlClient, seconds: number) {
  return isSqlite(sql)
    ? sql`canopy_timestamp_add(s.last_dismissal_at, ${seconds * 1000})`
    : sql`s.last_dismissal_at + make_interval(secs => ${seconds})`;
}

export function mutedThread(sql: SqlClient.SqlClient, threadId: Statement.Fragment, owner: Statement.Fragment) {
  if (!isSqlite(sql)) return sql`mobile_push_thread_muted(${threadId}, ${owner})`;

  return sql`EXISTS (SELECT 1 FROM mobile_push_muted_threads WHERE thread_id = ${threadId} AND owner_user_id = ${owner})`;
}

export function executionThread(sql: SqlClient.SqlClient, threadId: Statement.Fragment, owner: Statement.Fragment) {
  if (!isSqlite(sql)) return sql`false`;

  return sql`EXISTS (SELECT 1 FROM autoresearch_threads a WHERE a.thread_id = ${threadId}
    AND a.owner_user_id = ${owner} AND a.run_id IS NOT NULL)`;
}

/** Recheck the exact event, including jobs queued before the owner and run filters were installed. */
export function eligiblePushEvent(sql: SqlClient.SqlClient) {
  const turns = isSqlite(sql)
    ? sql`mobile_push_thread_turns`
    : sql`(
    SELECT u.id, u.thread_id FROM turns u
    WHERE (u.trigger = 'user' AND u.author_user_id = o.owner_user_id
      AND coalesce(u.input->'humanAuthored', u.input->'ownerSubmitted') = 'true'::jsonb)
      OR EXISTS (SELECT 1 FROM turn_steers s WHERE s.turn_id = u.id AND s.thread_id = u.thread_id
        AND s.author_user_id = o.owner_user_id AND s.status = 'delivered'
        AND coalesce(s.input->'humanAuthored', s.input->'ownerSubmitted') = 'true'::jsonb)
  )`;

  const botTurns = isSqlite(sql)
    ? sql`mobile_push_owner_bot_turns`
    : sql`(
    SELECT t.id, t.bot_id FROM bot_turns t JOIN bot_messages m ON m.turn_id = t.id
    WHERE ${ownerBotInput(sql)}
  )`;

  return sql`CASE
    WHEN o.event_kind = 'autoresearch' THEN o.event_id = o.destination_id
    WHEN o.event_kind IN ('turn', 'interaction') AND ${executionThread(sql, sql`o.destination_id`, sql`o.owner_user_id`)}
      THEN o.event_kind = 'interaction' AND EXISTS (SELECT 1 FROM interaction_requests i
        WHERE i.id = o.event_id AND i.thread_id = o.destination_id AND i.routed_to = 'human')
    WHEN o.event_kind IN ('turn', 'interaction') THEN
    EXISTS (SELECT 1 FROM ${turns} eligible WHERE eligible.thread_id = o.destination_id AND eligible.id =
      CASE WHEN o.event_kind = 'turn' THEN o.event_id ELSE
        (SELECT i.turn_id FROM interaction_requests i WHERE i.id = o.event_id AND i.thread_id = o.destination_id) END)
    ELSE EXISTS (SELECT 1 FROM ${botTurns} eligible WHERE eligible.bot_id = o.destination_id AND eligible.id =
      CASE WHEN o.event_kind = 'message' THEN
        (SELECT m.turn_id FROM bot_messages m WHERE m.id = o.event_id AND m.bot_id = o.destination_id)
      ELSE (SELECT a.turn_id FROM bot_approvals a WHERE a.id = o.event_id AND a.bot_id = o.destination_id) END)
    END`;
}
