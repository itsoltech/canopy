import { daysFromNow, databaseNow, rowLock, isSqlite } from "../store/storage-sql.ts";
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
  isSqlite(sql)
    ? sql`(NOT EXISTS(SELECT 1 FROM threads c WHERE c.parent_thread_id=target.id AND c.purged_at IS NULL)
    AND NOT EXISTS(WITH RECURSIVE dependents(id,purged_at) AS (
      SELECT f.id,f.purged_at FROM threads f WHERE f.fork_source_thread_id=target.id
      UNION ALL SELECT f.id,f.purged_at FROM threads f JOIN dependents d ON f.fork_source_thread_id=d.id)
      SELECT 1 FROM dependents WHERE purged_at IS NULL)
    AND NOT EXISTS(SELECT 1 FROM turns u WHERE u.thread_id=target.id AND u.status IN ('queued','running'))
    -- Delete already stops execution and discards late projections. A stale background item cannot
    -- permanently retain a closed thread after its recovery window has expired.
    AND NOT EXISTS(SELECT 1 FROM thread_items i JOIN threads t ON t.id=i.thread_id
      WHERE i.thread_id=target.id AND i.type='background_task' AND i.status='in_progress'
        AND (t.deleted_at IS NULL OR t.deleted_at>${daysFromNow(sql, -31)}))
    AND NOT EXISTS(SELECT 1 FROM worker_commands c WHERE c.thread_id=target.id
      AND c.status IN ('pending','delivered') AND (c.expires_at>${databaseNow(sql)} OR c.kind IN ('rewindThread','unloadThread')))
    AND NOT EXISTS(SELECT 1 FROM import_items i WHERE i.thread_id=target.id AND i.status IN ('pending','importing'))
    AND NOT EXISTS(SELECT 1 FROM connector_executions c WHERE c.thread_id=target.id AND c.status='running')
    AND NOT EXISTS(SELECT 1 FROM github_mutation_receipts r WHERE r.thread_id=target.id AND r.state='in_flight')
    AND NOT EXISTS(SELECT 1 FROM computer_moves m WHERE m.owner_user_id=target.owner_user_id AND m.kind='thread' AND m.item_id=target.id
        AND m.state NOT IN ('done','aborted'))
    AND NOT EXISTS(SELECT 1 FROM thread_image_publications p WHERE p.thread_id=target.id
      AND p.state='reserved' AND p.expires_at>${databaseNow(sql)}))`
    : sql`thread_retention_ready(target.id)`;

const eligible = (sql: SqlClient.SqlClient, days: number) =>
  sql`target.purged_at IS NULL
      AND ((target.deleted_at IS NULL AND ${days}>0 AND target.archived_at<=${daysFromNow(sql, -days)})
        OR target.deleted_at<=${daysFromNow(sql, -31)})
      AND target.moved_to IS NULL AND target.rewind_pending_id IS NULL
      AND ${retentionReady(sql)}`;

const fenceExpiredThread = (sql: SqlClient.SqlClient, owner: string) =>
  sql
    .withTransaction(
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

        const candidates = yield* sql<{ id: string }>`SELECT target.id FROM threads target
      WHERE target.owner_user_id=${owner} AND ${eligible(sql, days)}
      ORDER BY coalesce(target.deleted_at,target.archived_at),target.id LIMIT 256 ${rowLock(sql, sql`FOR UPDATE OF target SKIP LOCKED`)}`;

        for (const candidate of candidates) {
          yield* lockContent(sql, candidate.id);

          // Read again after acquiring the execution row; dependency changes may have committed meanwhile.
          if (
            !(yield* sql`SELECT 1 FROM threads target WHERE target.id=${candidate.id} AND target.owner_user_id=${owner} AND ${eligible(sql, days)}`)
              .length
          )
            continue;

          yield* sql`UPDATE threads SET purged_at=${databaseNow(sql)},deleted_at=coalesce(deleted_at,${databaseNow(sql)}),
        deletion_batch_id=coalesce(deletion_batch_id,id),
        title_requested=false,title_revision=title_revision+1,title='',title_context='',settings='{}',
        status_detail=NULL,newest_pull_request=NULL,schedule_name=''
        WHERE id=${candidate.id}`;

          return [candidate.id];
        }

        return [];
      }),
    )
    .pipe(Effect.catchTag("ThreadContentBusy", () => Effect.succeed([])));

const prunePendingThread = (sql: SqlClient.SqlClient, owner: string) =>
  sql
    .withTransaction(
      Effect.gen(function* () {
        const pending = (yield* sql<{ id: string }>`SELECT id FROM threads WHERE owner_user_id=${owner}
      AND purged_at IS NOT NULL AND purge_completed_at IS NULL
      ORDER BY purged_at,id LIMIT 1 ${rowLock(sql, sql`FOR UPDATE SKIP LOCKED`)}`)[0];

        if (!pending) return 0;

        yield* lockContent(sql, pending.id);

        if (isSqlite(sql))
          return yield* withSqliteContext(sql, "canopy.thread_purge", pending.id, pruneThreadContent(sql, pending.id));
        yield* sql`SELECT set_config('canopy.thread_purge',${pending.id},true)`;

        return yield* pruneThreadContent(sql, pending.id);
      }),
    )
    .pipe(Effect.catchTag("ThreadContentBusy", () => Effect.succeed(0)));

/** Qualification is reversible until this transaction commits. Started purges finish after an opt-out. */
export const pruneExpiredThreads = (sql: SqlClient.SqlClient, owner: string) =>
  Effect.gen(function* () {
    const ids = yield* fenceExpiredThread(sql, owner);

    const touched = yield* prunePendingThread(sql, owner);

    return { ids, touched: touched + ids.length };
  });
