import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { isSqlite } from "../store/storage-sql.ts";

/** Call only after a local creation, never when importing or receiving a moved thread. */
export function recordCreatedThread(sql: SqlClient.SqlClient, threadId: string, delegated: boolean) {
  if (!isSqlite(sql)) return Effect.void;

  return sql`
    INSERT INTO owner_activity_days (owner_user_id, day, threads, subagents)
    SELECT owner_user_id, substr(created_at, 1, 10), 1, ${delegated} FROM threads WHERE id = ${threadId}
    ON CONFLICT (owner_user_id, day) DO UPDATE SET
      threads = owner_activity_days.threads + excluded.threads,
      subagents = owner_activity_days.subagents + excluded.subagents`;
}

/** Called under the ingest transaction's thread lock, on the first write of started_at. */
export function recordStartedTurn(sql: SqlClient.SqlClient, turnId: string) {
  if (!isSqlite(sql)) return Effect.void;

  return Effect.gen(function* () {
    const [turn] = yield* sql<{ owner: string; day: string; provider: string | null; profile: string }>`
      SELECT t.owner_user_id AS owner, substr(u.started_at, 1, 10) AS day, u.provider,
        coalesce(nullif(u.provider_profile_id, ''), 'native') AS profile
      FROM turns u JOIN threads t ON t.id = u.thread_id
      WHERE u.id = ${turnId} AND u.started_at IS NOT NULL AND u.trigger <> 'import'`;

    if (!turn) return;
    yield* sql`
      INSERT INTO owner_activity_days (owner_user_id, day, turns) VALUES (${turn.owner}, ${turn.day}, 1)
      ON CONFLICT (owner_user_id, day) DO UPDATE SET turns = owner_activity_days.turns + 1`;

    if (!turn.provider) return;
    yield* sql`
      INSERT INTO owner_activity_agents (owner_user_id, day, provider, profile_id)
      VALUES (${turn.owner}, ${turn.day}, ${turn.provider}, ${turn.profile})
      ON CONFLICT (owner_user_id, day, provider, profile_id) DO NOTHING`;
  });
}

/** Called once for a newly projected chat item from live worker ingestion. */
export function recordThreadMessage(sql: SqlClient.SqlClient, threadId: string, seq: bigint, turnId: string) {
  if (!isSqlite(sql)) return Effect.void;

  return sql`
    INSERT INTO owner_activity_days (owner_user_id, day, messages)
    SELECT t.owner_user_id, substr(e.occurred_at, 1, 10), 1
    FROM thread_events e JOIN threads t ON t.id = e.thread_id
    JOIN turns u ON u.id = ${turnId} AND u.thread_id = t.id
    WHERE e.thread_id = ${threadId} AND e.seq = ${seq} AND u.trigger <> 'import'
    ON CONFLICT (owner_user_id, day) DO UPDATE SET messages = owner_activity_days.messages + 1`;
}
