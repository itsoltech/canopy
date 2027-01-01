import type { SqlClient } from "effect/sql";
import { databaseNow, isSqlite } from "./storage-sql.ts";

// The run owns its generated prompts. A human message, draft or another conversation
// that needs the history changes the lifetime of the thread and its checkout.
export const researchContinuation = (sql: SqlClient.SqlClient) => sql`(
  t.moved_to IS NOT NULL OR t.origin<>'user' OR t.kind<>'main' OR t.fork_source_thread_id IS NOT NULL
  OR EXISTS (SELECT 1 FROM threads f WHERE f.fork_source_thread_id=t.id AND f.deleted_at IS NULL)
  OR EXISTS (SELECT 1 FROM turns u WHERE u.thread_id=t.id AND (
    json_type(u.input,'$.humanAuthored')='true' OR json_type(u.input,'$.ownerSubmitted')='true'))
  OR EXISTS (SELECT 1 FROM turn_steers s WHERE s.thread_id=t.id AND (
    json_type(s.input,'$.humanAuthored')='true' OR json_type(s.input,'$.ownerSubmitted')='true'))
  OR EXISTS (SELECT 1 FROM schedules s WHERE s.thread_id=t.id AND s.status IN ('active','paused'))
  OR EXISTS (SELECT 1 FROM composer_drafts d WHERE d.owner_user_id=t.owner_user_id AND d.thread_id=t.id
    AND NOT d.sent AND d.expires_at>${databaseNow(sql)})
)`;

export const activeResearchThread = (sql: SqlClient.SqlClient) =>
  isSqlite(sql)
    ? sql`EXISTS (SELECT 1 FROM autoresearch_threads a
    JOIN autoresearch_runs r ON r.id=a.run_id AND r.owner_user_id=a.owner_user_id
    WHERE a.owner_user_id=t.owner_user_id AND a.thread_id=t.id AND r.status IN ('running','paused'))`
    : sql`false`;
