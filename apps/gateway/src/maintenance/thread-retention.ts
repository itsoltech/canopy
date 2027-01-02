import { daysFromNow, databaseNow, rowLock, isSqlite, uuidSet } from "../store/storage-sql.ts";
import { withSqliteContext } from "@canopy/db/sqlite-client";
import { Data, Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { pruneThreadContent } from "./thread-content.ts";

class ThreadContentBusy extends Data.TaggedError("ThreadContentBusy") {}

const lockContent = (sql: SqlClient.SqlClient, id: string) =>
  Effect.gen(function* () {
    if (isSqlite(sql)) return;

    // Derived journals take global -> content. Never hold content while waiting for global.
    const journal = (yield* sql<{ locked: boolean }>`SELECT pg_try_advisory_xact_lock(
      hashtextextended('canopy.thread_mirror_journal',0)) AS locked`)[0];

    if (!journal?.locked) return yield* Effect.fail(new ThreadContentBusy());

    const row = (yield* sql<{ locked: boolean }>`SELECT pg_try_advisory_xact_lock(
      hashtextextended('canopy.thread_content.'||${id},0)) AS locked`)[0];

    if (!row?.locked) return yield* Effect.fail(new ThreadContentBusy());
  });

/** The row lock also fences restore, unarchive, new children/forks and event ingestion. */
const retentionReady = (sql: SqlClient.SqlClient) =>
  sql`(NOT EXISTS(SELECT 1 FROM threads c WHERE c.parent_thread_id=target.id AND c.purged_at IS NULL)
    AND NOT EXISTS(WITH RECURSIVE dependents(id,purged_at) AS (
      SELECT f.id,f.purged_at FROM threads f WHERE f.fork_source_thread_id=target.id
      UNION ALL SELECT f.id,f.purged_at FROM threads f JOIN dependents d ON f.fork_source_thread_id=d.id)
      SELECT 1 FROM dependents WHERE purged_at IS NULL)
    AND NOT EXISTS(SELECT 1 FROM turns u WHERE u.thread_id=target.id AND u.status IN ('queued','running'))
    -- After Delete late events are acknowledged without updating the background item.
    AND (target.deleted_at IS NOT NULL OR NOT EXISTS(SELECT 1 FROM thread_items i
      WHERE i.thread_id=target.id AND i.type='background_task' AND i.status='in_progress'))
    AND NOT EXISTS(SELECT 1 FROM worker_commands c WHERE c.thread_id=target.id
      AND c.status IN ('pending','delivered') AND (c.expires_at>${databaseNow(sql)} OR c.kind IN ('rewindThread','unloadThread')))
    AND NOT EXISTS(SELECT 1 FROM import_items i WHERE i.thread_id=target.id AND i.status IN ('pending','importing'))
    AND NOT EXISTS(SELECT 1 FROM connector_executions c WHERE c.thread_id=target.id AND c.status='running')
    AND NOT EXISTS(SELECT 1 FROM github_mutation_receipts r WHERE r.thread_id=target.id AND r.state='in_flight')
    AND NOT EXISTS(SELECT 1 FROM computer_moves m WHERE m.owner_user_id=target.owner_user_id AND m.kind='thread' AND m.item_id=target.id
        AND m.state NOT IN ('done','aborted'))
    AND NOT EXISTS(SELECT 1 FROM thread_image_publications p WHERE p.thread_id=target.id
      AND p.state='reserved' AND p.expires_at>${databaseNow(sql)}))`;

type RetentionScope = { days: number } | { deleted: readonly string[] };

export function retentionCandidate(sql: SqlClient.SqlClient, owner: string, scope: RetentionScope, recheckId?: string) {
  const days = "days" in scope ? scope.days : 0;
  const deleted = sql`target.deleted_at IS NOT NULL`;
  const expired = sql`target.deleted_at IS NULL AND ${days}>0 AND target.archived_at<=${daysFromNow(sql, -days)}`;

  const ready = sql`target.owner_user_id=${owner} AND target.purged_at IS NULL
    AND target.moved_to IS NULL AND target.rewind_pending_id IS NULL
    ${"deleted" in scope ? sql`AND target.id IN (${uuidSet(sql, scope.deleted)})` : sql``}
    AND ${retentionReady(sql)}`;

  if (recheckId !== undefined)
    return sql<{ id: string }>`SELECT target.id FROM threads target
      WHERE target.id=${recheckId} AND (${deleted} OR (${expired})) AND ${ready}`;

  // Merge the two partial indexes in date/id order. Each scan stops at its first unblocked thread.
  if (isSqlite(sql))
    return sql<{ id: string }>`SELECT target.id,target.deleted_at AS sort_at FROM threads target
      WHERE ${deleted} AND ${ready}
      ${
        days > 0
          ? sql`UNION ALL SELECT target.id,target.archived_at FROM threads target
        WHERE ${expired} AND ${ready}`
          : sql``
      }
      ORDER BY sort_at,id LIMIT 1`;

  return sql<{ id: string }>`SELECT target.id FROM threads target
    WHERE (${deleted} OR (${expired})) AND ${ready}
    ORDER BY coalesce(target.deleted_at,target.archived_at),target.id LIMIT 1 ${rowLock(sql, sql`FOR UPDATE OF target SKIP LOCKED`)}`;
}

const fenceThread = (sql: SqlClient.SqlClient, owner: string, scope: RetentionScope) =>
  sql
    .withTransaction(
      Effect.gen(function* () {
        const [candidate] = yield* retentionCandidate(sql, owner, scope);

        if (!candidate) return [];

        yield* lockContent(sql, candidate.id);

        // Read again after acquiring the execution row; dependency changes may have committed meanwhile.
        if (!(yield* retentionCandidate(sql, owner, scope, candidate.id)).length) return [];

        yield* sql`UPDATE threads SET purged_at=${databaseNow(sql)},deleted_at=coalesce(deleted_at,${databaseNow(sql)}),
        deletion_batch_id=coalesce(deletion_batch_id,id),
        title_requested=false,title_revision=title_revision+1,title='',title_context='',settings='{}',
        status_detail=NULL,newest_pull_request=NULL,schedule_name=''
        WHERE id=${candidate.id}`;

        return [candidate.id];
      }),
    )
    .pipe(Effect.catchTag("ThreadContentBusy", () => Effect.succeed([])));

const fenceExpiredThread = (sql: SqlClient.SqlClient, owner: string) =>
  sql.withTransaction(
    Effect.gen(function* () {
      // SHARE, not KEY SHARE: disabling archive retention must serialize with qualification.
      const locked =
        yield* sql`SELECT user_id FROM user_settings WHERE user_id=${owner} ${rowLock(sql, sql`FOR SHARE SKIP LOCKED`)}`;

      if (!locked.length && (yield* sql`SELECT 1 FROM user_settings WHERE user_id=${owner}`).length) return [];

      const settings = (yield* sql<{ days: number }>`SELECT ${
        isSqlite(sql)
          ? sql`CASE WHEN (settings->>'$.threadRetention.archivedThreadDays') REGEXP '^[0-9]{1,5}$' THEN CAST(settings->>'$.threadRetention.archivedThreadDays' AS INTEGER) ELSE 0 END`
          : sql`CASE
      WHEN settings#>>'{threadRetention,archivedThreadDays}' ~ '^[0-9]{1,5}$'
        THEN (settings#>>'{threadRetention,archivedThreadDays}')::int ELSE 0 END`
      } AS days
      FROM user_settings WHERE user_id=${owner}`)[0];

      const days = settings && settings.days >= 1 && settings.days <= 36500 ? settings.days : 0;

      return yield* fenceThread(sql, owner, { days });
    }),
  );

const pruneFencedContent = (sql: SqlClient.SqlClient, threadId: string) =>
  Effect.gen(function* () {
    if (isSqlite(sql))
      return yield* withSqliteContext(sql, "canopy.thread_purge", threadId, pruneThreadContent(sql, threadId));
    yield* sql`SELECT set_config('canopy.thread_purge',${threadId},true)`;

    return yield* pruneThreadContent(sql, threadId);
  });

/** Start one bounded batch on the deleted family. Blocked leaves and subsequent batches are durable maintenance work. */
export const startDeletedThreadPurge = (sql: SqlClient.SqlClient, owner: string, deleted: readonly string[]) =>
  Effect.gen(function* () {
    const [thread] = yield* fenceThread(sql, owner, { deleted });

    if (thread) yield* pruneFencedContent(sql, thread);

    // Advance the next batch even if this deletion is waiting for its worker to acknowledge unload.
    // On PostgreSQL maintenance can already own this row while trying to qualify a thread.
    yield* sql`UPDATE database_maintenance SET next_run_at=${databaseNow(sql)} WHERE owner_user_id IN (
      SELECT owner_user_id FROM database_maintenance WHERE owner_user_id=${owner} AND next_run_at>${databaseNow(sql)}
      ${rowLock(sql, sql`FOR UPDATE SKIP LOCKED`)})`;
  });

const prunePendingThread = (sql: SqlClient.SqlClient, owner: string) =>
  sql
    .withTransaction(
      Effect.gen(function* () {
        const pending = (yield* sql<{ id: string }>`SELECT id FROM threads WHERE owner_user_id=${owner}
      AND purged_at IS NOT NULL AND purge_completed_at IS NULL
      ORDER BY purged_at,id LIMIT 1 ${rowLock(sql, sql`FOR UPDATE SKIP LOCKED`)}`)[0];

        if (!pending) return 0;

        yield* lockContent(sql, pending.id);

        return yield* pruneFencedContent(sql, pending.id);
      }),
    )
    .pipe(Effect.catchTag("ThreadContentBusy", () => Effect.succeed(0)));

/** Archive retention settings can change until qualification. A started purge always finishes. */
export const pruneExpiredThreads = (sql: SqlClient.SqlClient, owner: string) =>
  Effect.gen(function* () {
    const ids = yield* fenceExpiredThread(sql, owner);

    const touched = yield* prunePendingThread(sql, owner);

    return { ids, touched: touched + ids.length };
  });
