import { databaseNow, isSqlite, rowLock, uuidSet } from "./storage-sql.ts";
import { lockedOwnerModule } from "./module-access.ts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { Invalid, NotFound, type Fx } from "./errors.ts";
import { configLock } from "../config-sync/persistence.ts";
import { mergeArchiveAllowed, mergeArchiveIdle } from "./thread-merge-archive.ts";
import { inactiveArchiveAllowed, lockInactiveArchiveFamily } from "./thread-inactivity-archive.ts";
import { stopThreadResources, type Dispatch } from "./thread-cleanup.ts";

export type ArchiveReason = "user" | "merge" | "inactivity";

interface Owned {
  id: string;
  parent_thread_id: string | null;
  deleted_at: Date | null;
  deletion_batch_id: string | null;
  archived_at: Date | null;
  archived_by: string | null;
  moved_to: string | null;
  purged_at: Date | null;
}

// Lifecycle writes preserve thread keys. A side thread can recheck its parent FK while the cascade waits for it.
const owned = (sql: SqlClient.SqlClient, userId: string, threadId: string, deleted = false) =>
  Effect.gen(function* () {
    const row =
      (yield* sql<Owned>`SELECT id, parent_thread_id, deleted_at, deletion_batch_id, archived_at, archived_by, moved_to, purged_at FROM threads
    WHERE id = ${threadId} AND owner_user_id = ${userId} ${rowLock(sql, sql`FOR NO KEY UPDATE`)}`)[0];

    if (!row || (!deleted && row.deleted_at)) return yield* Effect.fail(new NotFound("thread not found"));

    if (row.purged_at) return yield* Effect.fail(new Invalid("this thread has been permanently deleted"));

    return row;
  });

/** Reopening takes the same thread → worktree locks as cleanup before exposing local work again. */
const requireReopenableWorktrees = (sql: SqlClient.SqlClient, ids: string[]) =>
  Effect.gen(function* () {
    yield* sql`SELECT id FROM threads WHERE id IN (${uuidSet(sql, ids)}) ORDER BY id ${rowLock(sql, sql`FOR NO KEY UPDATE`)}`;

    const trees = yield* sql<{ removal_token: string | null }>`SELECT w.removal_token FROM worktrees w
      WHERE w.id IN (SELECT worktree_id FROM threads WHERE id IN (${uuidSet(sql, ids)}))
      ORDER BY w.id ${rowLock(sql, sql`FOR UPDATE`)}`;

    if (trees.some((tree) => tree.removal_token))
      return yield* Effect.fail(new Invalid("Worktree cleanup is in progress. Wait for it to finish, then retry."));
  });

export const archiveChildren = (
  sql: SqlClient.SqlClient,
  userId: string,
  threadId: string,
  archived: boolean,
  lock?: "active" | "all",
) =>
  sql<{ id: string; archived_at: Date | null }>`SELECT id, archived_at FROM threads
    WHERE parent_thread_id = ${threadId} AND owner_user_id = ${userId} AND deleted_at IS NULL
      AND (CASE WHEN ${archived} THEN (${lock === "all"} OR archived_at IS NULL)
        ELSE archived_at IS NOT NULL AND archived_by = 'cascade' AND archived_by_thread_id = ${threadId} END)
    ORDER BY id ${lock ? rowLock(sql, sql`FOR NO KEY UPDATE`) : sql``}`;

export type AuthorizeArchive = (sql: SqlClient.SqlClient, ids: readonly string[]) => Fx<void>;

export const ARCHIVE_SIDE_THREADS = "The selection is missing active side threads. Review the list and try again.";

export const authorizeArchiveSelection =
  (approved: ReadonlySet<string>): AuthorizeArchive =>
  (_, ids) =>
    ids.some((id) => !approved.has(id)) ? Effect.fail(new Invalid(ARCHIVE_SIDE_THREADS)) : Effect.void;

function threadArchiving(sql: SqlClient.SqlClient, dispatch: Dispatch) {
  return (
    ownerInput: string,
    threadInput: string,
    archived: boolean,
    reason: ArchiveReason = "user",
    authorize?: AuthorizeArchive,
  ) =>
    sql.withTransaction(
      Effect.gen(function* () {
        const userId = ownerInput.toLowerCase();
        const threadId = threadInput.toLowerCase();

        if (reason !== "user") {
          if (!(yield* lockedOwnerModule(sql, userId, "threads"))) return { ids: [], commands: [] };
          yield* configLock(sql, userId);
        }

        if (reason === "inactivity" && !(yield* lockInactiveArchiveFamily(sql, userId, threadId)))
          return { ids: [], commands: [] };

        const row = yield* owned(sql, userId, threadId);

        if (reason === "merge" && !(yield* mergeArchiveAllowed(sql, userId, threadId)).length)
          return { ids: [], commands: [] };

        if (Boolean(row.archived_at) === archived) {
          if (authorize) yield* authorize(sql, [threadId]);

          return { ids: [threadId], commands: [] };
        }

        if (
          !archived &&
          row.parent_thread_id &&
          (yield* sql`SELECT id FROM threads WHERE id = ${row.parent_thread_id} AND archived_at IS NOT NULL`).length
        )
          return yield* Effect.fail(new Invalid("unarchive the parent thread first"));

        // When checking approval scope, lock archived children too before deciding the cascade.
        const children = row.parent_thread_id
          ? []
          : yield* archiveChildren(sql, userId, threadId, archived, archived && authorize ? "all" : "active");

        const ids = [threadId, ...children.filter((child) => !archived || !child.archived_at).map((child) => child.id)];

        if (authorize) yield* authorize(sql, ids);

        if (!archived) yield* requireReopenableWorktrees(sql, ids);

        if (reason === "merge" && !(yield* mergeArchiveIdle(sql, ids))) return { ids: [], commands: [] };

        if (reason === "inactivity" && !(yield* inactiveArchiveAllowed(sql, userId, threadId)).length)
          return { ids: [], commands: [] };

        const commands = archived ? yield* stopThreadResources(sql, dispatch, ids) : [];
        yield* sql`UPDATE threads SET status = CASE WHEN ${archived} THEN 'archived'
        WHEN EXISTS (SELECT 1 FROM thread_imports ti WHERE ti.thread_id = threads.id AND ti.mode='history') THEN 'idle'
        WHEN EXISTS (SELECT 1 FROM turns u WHERE u.thread_id = threads.id AND u.status = 'running') THEN 'running'
        WHEN runtime = 'worker' AND provider_thread_id IS NULL THEN CASE WHEN status_detail IS NULL THEN 'creating' ELSE 'failed' END ELSE 'idle' END,
      archived_at = CASE WHEN ${archived} THEN coalesce(archived_at, ${databaseNow(sql)}) ELSE NULL END,
      inactivity_archive_reopened_at = CASE WHEN ${archived} THEN inactivity_archive_reopened_at ELSE ${isSqlite(sql) ? databaseNow(sql) : sql`clock_timestamp()`} END,
      auto_archive_on_merge = CASE WHEN ${!archived && row.archived_by === "merge"} THEN false ELSE auto_archive_on_merge END,
      archived_by = CASE WHEN ${archived} THEN CASE WHEN id = ${threadId} THEN ${reason} ELSE 'cascade' END ELSE NULL END,
      archived_by_thread_id = CASE WHEN ${archived} AND id <> ${threadId} THEN ${isSqlite(sql) ? sql`${threadId}` : sql`${threadId}::uuid`} ELSE NULL END
      WHERE id IN (${uuidSet(sql, ids)})`;

        if (reason === "merge")
          yield* sql`INSERT INTO audit_log (id,actor_user_id,action,target_type,target_id,details)
            VALUES (${Bun.randomUUIDv7()},${userId},'thread.auto_archive_on_merge','thread',${threadId},
              '{"source":"system","reason":"all linked pull requests merged"}')`;

        if (reason === "inactivity")
          yield* sql`INSERT INTO audit_log (id,actor_user_id,action,target_type,target_id,details)
            VALUES (${Bun.randomUUIDv7()},${userId},'thread.auto_archive_inactivity','thread',${threadId},
              '{"source":"system","reason":"inactivity"}')`;

        return { ids, commands };
      }),
    );
}

/** All lifecycle transitions lock the same thread rows as the turn queue. Interrupts go into the durable
 * outbox before a thread is hidden, including an offline worker. Restoring never restarts work. */
export function threadLifecycle(sql: SqlClient.SqlClient, dispatch: Dispatch) {
  return {
    setThreadRead: (userId: string, threadId: string, unread: boolean) =>
      sql.withTransaction(
        Effect.gen(function* () {
          yield* owned(sql, userId, threadId);
          yield* sql`INSERT INTO thread_reads (user_id, thread_id, seen_seq, marked_unread)
        SELECT owner_user_id, id, last_seq, ${unread} FROM threads WHERE id = ${threadId} AND owner_user_id = ${userId}
        ON CONFLICT (user_id, thread_id) DO UPDATE SET seen_seq = EXCLUDED.seen_seq, marked_unread = EXCLUDED.marked_unread, seen_at = ${databaseNow(sql)}`;
        }),
      ),
    setThreadArchived: threadArchiving(sql, dispatch),
    deleteThread: (userId: string, threadId: string) =>
      sql.withTransaction(
        Effect.gen(function* () {
          yield* owned(sql, userId, threadId);

          const rows = yield* sql<{
            id: string;
          }>`SELECT id FROM threads WHERE (id = ${threadId} OR parent_thread_id = ${threadId})
        AND owner_user_id = ${userId} AND deleted_at IS NULL ORDER BY id ${rowLock(sql, sql`FOR NO KEY UPDATE`)}`;

          const ids = rows.map((r) => r.id);
          const commands = yield* stopThreadResources(sql, dispatch, ids);
          // Late deleted-thread events are acknowledged without projection, so finish its turns here.
          yield* sql`UPDATE turns SET status='interrupted', interrupt_source='system',
            interrupt_reason='thread deleted', completed_at=${databaseNow(sql)}
            WHERE thread_id IN (${uuidSet(sql, ids)}) AND status='running'`;
          yield* sql`UPDATE threads SET deleted_at = ${databaseNow(sql)}, deletion_batch_id = ${threadId.toLowerCase()}, title_requested = false,
        title_revision = title_revision + 1 WHERE id IN (${uuidSet(sql, ids)})`;

          return { ids, commands };
        }),
      ),
    restoreThread: (userId: string, threadId: string) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const row = yield* owned(sql, userId, threadId, true);

          if (!row.deleted_at) return [row.id];

          // A thread that moved to a linked computer lives there now; restoring it here would make a second home.
          if (row.moved_to) return yield* Effect.fail(new Invalid("this thread moved to another computer"));

          if (row.parent_thread_id) {
            const [parent] = yield* sql<Pick<Owned, "archived_at" | "deleted_at">>`
              SELECT archived_at, deleted_at FROM threads
              WHERE id = ${row.parent_thread_id} AND owner_user_id = ${userId}`;

            if (parent?.deleted_at) return yield* Effect.fail(new Invalid("restore the parent thread first"));

            if (parent?.archived_at && !row.archived_at)
              return yield* Effect.fail(new Invalid("unarchive the parent thread first"));
          }

          const restored = yield* sql<{ id: string }>`SELECT id FROM threads
            WHERE owner_user_id = ${userId} AND deleted_at IS NOT NULL AND moved_to IS NULL AND purged_at IS NULL AND
            (id = ${threadId} OR (deletion_batch_id = ${threadId} AND parent_thread_id = ${threadId}))
            ORDER BY id ${rowLock(sql, sql`FOR NO KEY UPDATE`)}`;

          yield* requireReopenableWorktrees(
            sql,
            restored.map((thread) => thread.id),
          );

          const rows = yield* sql<{ id: string }>`UPDATE threads SET deleted_at = NULL, deletion_batch_id = NULL,
        inactivity_archive_reopened_at = ${isSqlite(sql) ? databaseNow(sql) : sql`clock_timestamp()`},
        status = CASE WHEN archived_at IS NOT NULL THEN 'archived'
          WHEN EXISTS (SELECT 1 FROM thread_imports ti WHERE ti.thread_id = threads.id AND ti.mode='history') THEN 'idle'
          WHEN EXISTS (SELECT 1 FROM turns u WHERE u.thread_id = threads.id AND u.status = 'running') THEN 'running'
          WHEN runtime = 'worker' AND provider_thread_id IS NULL THEN CASE WHEN status_detail IS NULL THEN 'creating' ELSE 'failed' END ELSE 'idle' END
        WHERE id IN (${uuidSet(
          sql,
          restored.map((thread) => thread.id),
        )}) RETURNING id`;

          return rows.map((r) => r.id);
        }),
      ),
  };
}

export type ThreadLifecycle = ReturnType<typeof threadLifecycle>;
