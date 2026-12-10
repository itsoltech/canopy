import { timestampParam } from "../sql-values.ts";
import { appendWarning, historyTarget } from "./sql.ts";
import { databaseNow, uuidSet } from "../store/storage-sql.ts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import type { JsonValue } from "@bufbuild/protobuf";
import { ownerModule } from "../store/module-access.ts";
import { restoreOwner, revertAppend, ThreadContinued, toHistory } from "./append.ts";
import { admitImport, importTransaction, withImportModule, type Locks } from "./locks.ts";

/**
 * Changes of import runs and items (docs/import.md, "Przebieg"), each one transaction through importTransaction:
 * what it may change is locked before it writes (locks.ts), and it writes nothing outside that.
 */

export const setRunStatus = (sql: SqlClient.SqlClient, runId: string, status: string, error: string | null = null) =>
  sql`UPDATE import_runs SET status = ${status}, error = ${error}, updated_at = ${databaseNow(sql)},
             finished_at = CASE WHEN ${status} IN ('completed', 'failed', 'cancelled', 'undone') THEN ${databaseNow(sql)} END
       WHERE id = ${runId}`;

/** The run paused or stopped while one of its threads was being imported. */
export class ImportStopped extends Error {
  constructor() {
    super("the import was stopped");
  }
}

/** The item is still being imported in a running run (both locked by the caller), or ImportStopped. */
export const fenceItem = (locks: Locks, itemId: string) => {
  const item = locks.items.get(itemId);
  const run = item ? locks.runs.get(item.run_id) : undefined;

  return run?.status === "running" && item && ["pending", "importing"].includes(item.status)
    ? Effect.void
    : Effect.fail(new ImportStopped());
};

/**
 * The runner's own transitions (pause, finish) happen only while the run is running, so a Cancel or Undo that got
 * there first stays terminal.
 */
export const runnerRunStatus = (sql: SqlClient.SqlClient, runId: string, status: string, error: string | null = null) =>
  importTransaction(sql, { runs: [runId] }, (locks) =>
    Effect.gen(function* () {
      if (locks.runs.get(runId)?.status !== "running") return false;
      yield* setRunStatus(sql, runId, status, error);

      return true;
    }),
  );

/** Called under the owner's module lock. Take only run locks, in the same id order as importTransaction. */
export const pauseThreadImports = (sql: SqlClient.SqlClient, owner: string) =>
  Effect.gen(function* () {
    const active = yield* sql<{ id: string }>`SELECT id FROM import_runs
      WHERE owner_user_id = ${owner} AND status = 'running' ORDER BY id`;

    for (const run of active)
      yield* sql`UPDATE import_runs SET status = 'paused', updated_at = ${databaseNow(sql)},
        error = 'The import continues when Threads is enabled and the worker is online.'
        WHERE id = ${run.id} AND status = 'running'`;
  });

/** Idle ticks only read the owner's open runs. A legacy running import can need pausing after a restart. */
export const openImports = (sql: SqlClient.SqlClient, owner: string, workerId?: string) =>
  Effect.gen(function* () {
    const open = yield* sql<{ id: string; worker_id: string; status: string; enabled: boolean }>`
      SELECT id, worker_id, status, ${ownerModule(sql, owner, "threads")} AS enabled FROM import_runs
      WHERE owner_user_id = ${owner} AND status IN ('running', 'paused')
        AND (CAST(${workerId ?? null} AS text) IS NULL OR worker_id = ${workerId ?? null})`;

    if (open[0]?.enabled) return open;

    if (open.some((run) => run.status === "running"))
      yield* withImportModule(sql, owner, (enabled) => (enabled ? Effect.void : pauseThreadImports(sql, owner)));

    return [];
  });

/** Resume only a paused run whose worker is back and whose module is enabled. */
export const resumePaused = (sql: SqlClient.SqlClient, owner: string, runId: string) =>
  withImportModule(sql, owner, (enabled) =>
    enabled
      ? Effect.map(
          sql`UPDATE import_runs SET status = 'running', error = NULL, updated_at = ${databaseNow(sql)}
         WHERE id = ${runId} AND owner_user_id = ${owner} AND status = 'paused' RETURNING id`,
          (rows) => rows.length > 0,
        )
      : Effect.succeed(false),
  );

/** Resume from the UI: failed threads again and the run running, only from a state that allows it. */
export const resumeRun = (sql: SqlClient.SqlClient, ownerId: string, runId: string) =>
  importTransaction(sql, { runs: [runId] }, (locks) =>
    Effect.gen(function* () {
      const run = locks.runs.get(runId);

      if (run?.owner_user_id !== ownerId || !["paused", "completed", "failed"].includes(run.status)) return false;
      yield* sql`
        UPDATE import_items SET status = CASE WHEN thread_id IS NULL THEN 'pending' ELSE 'importing' END, error = NULL,
               updated_at = ${databaseNow(sql)}
         WHERE run_id = ${runId} AND status = 'failed'`;
      yield* sql`UPDATE import_library_items SET status = 'pending', error = NULL, updated_at = ${databaseNow(sql)}
                  WHERE run_id = ${runId} AND status = 'failed'`;
      yield* setRunStatus(sql, runId, "running");

      return true;
    }),
  ).pipe(admitImport(sql, ownerId));

/**
 * The item failed, unless its run was stopped meanwhile (then nothing changes and `failed` is false). A thread that
 * got no turns is not left in the sidebar (Retry makes a new one): `dropped` names it. A native thread without its
 * session takes no turns (the database refuses them too): until Retry adopts it, it continues in a new one.
 */
export const failItem = (sql: SqlClient.SqlClient, itemId: string, error: string) =>
  importTransaction(sql, { items: [itemId] }, (locks) =>
    Effect.gen(function* () {
      const item = locks.items.get(itemId);

      if (!item || locks.runs.get(item.run_id)?.status !== "running" || !["pending", "importing"].includes(item.status))
        return { failed: false, dropped: undefined };
      yield* sql`
        UPDATE import_items SET status = 'failed', error = ${error}, updated_at = ${databaseNow(sql)}, attempts = attempts + 1
         WHERE id = ${itemId}`;

      if (item.thread_id)
        yield* sql`UPDATE thread_imports SET mode = 'history' WHERE thread_id = ${item.thread_id} AND mode = 'native'`;

      return { failed: true, dropped: yield* dropEmpty(sql, item.id, item.thread_id) };
    }),
  );

/** Within a transaction that locked the item and its thread: an empty thread goes, the item lets go of it. */
export const dropEmpty = (sql: SqlClient.SqlClient, itemId: string, threadId: string | null) =>
  Effect.gen(function* () {
    if (!threadId) return undefined;
    const turns = yield* sql`SELECT 1 FROM turns WHERE thread_id = ${threadId} LIMIT 1`;

    if (turns.length > 0) return undefined;
    yield* sql`UPDATE threads SET deleted_at = ${databaseNow(sql)} WHERE id = ${threadId} AND deleted_at IS NULL`;
    yield* sql`UPDATE import_items SET thread_id = NULL WHERE id = ${itemId}`;

    return threadId;
  });

/** The thread took a conversation of its own meanwhile: the adopted session is not set over it. */
export class SessionTaken extends Error {
  constructor() {
    super("This thread already continues another conversation.");
  }
}

/**
 * The item is done, unless its run was stopped meanwhile (then false). A natively continued thread gets its CLI
 * session in the same transaction, only if it has none or the same one.
 */
export const finishItem = (
  sql: SqlClient.SqlClient,
  itemId: string,
  adopted?: { readonly threadId: string; readonly sessionId: string },
) =>
  importTransaction(sql, { items: [itemId], threads: adopted ? [adopted.threadId] : [] }, (locks) =>
    Effect.gen(function* () {
      // A copy already made on the worker needs its receipt, including when the module was paused in flight.
      // Cancel/Undo still win when they have removed the item or rewound the thread.
      const item = locks.items.get(itemId);

      if (!(adopted && item?.status === "importing" && locks.runs.get(item.run_id)?.status === "paused"))
        yield* fenceItem(locks, itemId);

      if (adopted) {
        const set = yield* sql`
          UPDATE threads SET provider_thread_id = ${adopted.sessionId} WHERE id = ${adopted.threadId}
             AND (provider_thread_id IS NULL OR provider_thread_id = ${adopted.sessionId}) RETURNING id`;

        if (set.length === 0) return yield* Effect.fail(new SessionTaken());
        // Continues natively again (a failed attempt had turned it to history).
        yield* sql`UPDATE thread_imports SET mode = 'native' WHERE thread_id = ${adopted.threadId}`;
      }

      // Archived threads reject new turns. Restore the source archive after the final page is durable.
      yield* sql`UPDATE import_items SET status='done', error=NULL, updated_at=${databaseNow(sql)} WHERE id=${itemId}`;

      const [archive] = yield* sql<{
        archived: string;
        thread_id: string;
      }>`SELECT target->>'archivedAt' AS archived,thread_id
        FROM import_items i WHERE i.id=${itemId} AND i.agent_cli='t3' AND i.target->>'archivedAt' IS NOT NULL`;

      if (archive)
        yield* sql`UPDATE threads AS t SET status='archived', archived_at=${timestampParam(sql, archive.archived)}
        WHERE t.id=${archive.thread_id} AND t.archived_at IS NULL`;

      return true;
    }),
  ).pipe(
    Effect.catchIf(
      (e) => e instanceof ImportStopped,
      () => Effect.succeed(false),
    ),
  );

/**
 * At the end of the source: an item whose thread got no turns (a session without conversation) is done with a
 * warning and its empty thread goes, in one transaction. `empty` is false when the thread has turns (the caller
 * finishes it as usual) or the run was stopped meanwhile.
 */
export const finishEmpty = (sql: SqlClient.SqlClient, itemId: string, threadId: string) =>
  importTransaction(sql, { items: [itemId], threads: [threadId] }, (locks) =>
    Effect.gen(function* () {
      yield* fenceItem(locks, itemId);
      const turns = yield* sql`SELECT 1 FROM turns WHERE thread_id = ${threadId} LIMIT 1`;

      if (turns.length > 0) return { empty: false, dropped: undefined };
      yield* sql`
        UPDATE import_items SET warnings = ${appendWarning(sql, "Nothing to import")}, status = 'done', error = NULL,
               updated_at = ${databaseNow(sql)}
         WHERE id = ${itemId}`;

      return { empty: true, dropped: yield* dropEmpty(sql, itemId, threadId) };
    }),
  ).pipe(
    Effect.catchIf(
      (e) => e instanceof ImportStopped,
      () => Effect.succeed({ empty: true, dropped: undefined }),
    ),
  );

/** The session could not be adopted: the thread stays as history (it continues in a new thread), with the reason. */
export const adoptionFailed = (sql: SqlClient.SqlClient, itemId: string, threadId: string, reason: string) =>
  importTransaction(sql, { items: [itemId], threads: [threadId] }, (locks) =>
    Effect.gen(function* () {
      yield* fenceItem(locks, itemId);
      yield* sql`UPDATE thread_imports SET mode = 'history' WHERE thread_id = ${threadId}`;
      yield* sql`UPDATE import_items SET warnings = ${appendWarning(sql, reason)},
                        target = ${historyTarget(sql)} WHERE id = ${itemId}`;
    }),
  );

/** toHistory in its own transaction (the thread and its items locked). */
export const threadToHistory = (sql: SqlClient.SqlClient, threadId: string, reason: string) =>
  importTransaction(sql, { threads: [threadId] }, () => toHistory(sql, threadId, reason));

/**
 * Cancels a run in one transaction, with or without a runner: pending threads are left out, a new thread being
 * imported is removed (it holds only what the import wrote) and its source is free again; an append puts its thread
 * back as the earlier import left it. Returns the threads that changed.
 */
export const cancelRun = (sql: SqlClient.SqlClient, ownerId: string, runId: string) =>
  importTransaction(sql, { runs: [runId] }, (locks) =>
    Effect.gen(function* () {
      const run = locks.runs.get(runId);

      if (run?.owner_user_id !== ownerId || !["running", "paused"].includes(run.status)) return [];
      yield* setRunStatus(sql, runId, "cancelled");
      yield* sql`UPDATE import_items SET status = 'cancelled', updated_at = ${databaseNow(sql)} WHERE run_id = ${runId} AND status = 'pending'`;
      yield* sql`UPDATE import_library_items SET status = 'cancelled', updated_at = ${databaseNow(sql)} WHERE run_id = ${runId} AND status = 'pending'`;

      const removed = yield* sql<{ id: string; thread_id: string | null; base: JsonValue | null }>`
        UPDATE import_items SET status = 'cancelled', updated_at = ${databaseNow(sql)}
         WHERE run_id = ${runId} AND status = 'importing' RETURNING id, thread_id, base`;

      const threads: string[] = [];
      const reverted: string[] = [];

      for (const item of removed) {
        if (!item.thread_id) continue;
        const threadId = item.thread_id;

        // An append keeps the history imported before; only what it added goes. Something else happened in the
        // thread after the append (it cannot while importing): kept as it is then.
        const back = yield* revertAppend(sql, item).pipe(
          Effect.catchIf(
            (e) => e instanceof ThreadContinued,
            () => restoreOwner(sql, threadId).pipe(Effect.as(true)),
          ),
        );

        (back ? reverted : threads).push(threadId);
      }

      if (threads.length > 0)
        yield* sql`UPDATE threads SET deleted_at = ${databaseNow(sql)} WHERE id IN (${uuidSet(sql, threads)}) AND deleted_at IS NULL`;

      // Every thread that changed (removed or put back), for the UI.
      return [...threads, ...reverted];
    }),
  );

/**
 * Undo of a finished run in one transaction: threads it appended to go back to what the earlier import left
 * (ThreadContinued fails the whole undo when one went on after it; a natively continued one whose copy already took
 * the appended turns continues in a new thread), its items and the run are undone (the sources are free again), and
 * the threads it created are returned for the caller to delete. `undone` is false when the run is not finished.
 */
export const undoRun = (sql: SqlClient.SqlClient, ownerId: string, runId: string) =>
  importTransaction(sql, { runs: [runId] }, (locks) =>
    Effect.gen(function* () {
      const run = locks.runs.get(runId);

      if (run?.owner_user_id !== ownerId || !["completed", "failed", "cancelled"].includes(run.status))
        return { undone: false, created: [], reverted: [] };

      // A later import continued one of its threads: undoing this one would take that one's history too.
      if ([...locks.items.values()].some((i) => i.run_id === runId && i.status === "superseded"))
        return yield* Effect.fail(new ThreadContinued());

      const appends = yield* sql<{ id: string; thread_id: string | null; base: JsonValue | null }>`
        SELECT id, thread_id, base FROM import_items
         WHERE run_id = ${runId} AND base IS NOT NULL AND status IN ('done', 'failed') ORDER BY id`;

      const reverted: string[] = [];

      for (const item of appends) {
        // The append lets go of the source first: the earlier import takes it back.
        yield* sql`UPDATE import_items SET status = 'undone', updated_at = ${databaseNow(sql)} WHERE id = ${item.id}`;

        if (!item.thread_id || !(yield* revertAppend(sql, item))) continue;
        reverted.push(item.thread_id);
        yield* toHistory(sql, item.thread_id, "Continues in a new thread: its CLI copy has turns that were removed.");
      }

      const created = yield* sql<{ thread_id: string }>`
        SELECT i.thread_id FROM import_items i JOIN threads t ON t.id = i.thread_id
         WHERE i.run_id = ${runId} AND t.deleted_at IS NULL AND i.base IS NULL`;

      yield* sql`UPDATE import_items SET status = 'undone', updated_at = ${databaseNow(sql)} WHERE run_id = ${runId} AND status <> 'cancelled'`;
      yield* setRunStatus(sql, runId, "undone");

      return { undone: true, created: created.map((r) => r.thread_id), reverted };
    }),
  );

/** Items whose thread the owner deleted no longer hold their source. */
export const releaseDeleted = (sql: SqlClient.SqlClient, ownerId: string, workerId: string) =>
  Effect.gen(function* () {
    const held = yield* sql<{ id: string }>`
      SELECT i.id FROM import_items i JOIN threads t ON t.id = i.thread_id
       WHERE t.deleted_at IS NOT NULL AND i.owner_user_id = ${ownerId} AND i.worker_id = ${workerId}
         AND i.status IN ('done', 'failed', 'importing')`;

    if (held.length === 0) return;
    const ids = held.map((r) => r.id);

    yield* importTransaction(
      sql,
      { items: ids },
      () => sql`
        UPDATE import_items AS i SET status = 'undone', updated_at = ${databaseNow(sql)} FROM threads t
         WHERE t.id = i.thread_id AND t.deleted_at IS NOT NULL AND i.id IN (${uuidSet(sql, ids)})
           AND i.status IN ('done', 'failed', 'importing')`,
    );
  });
