import { databaseNow, isSqlite, rowLock, secondsFromNow } from "./storage-sql.ts";
import { lockedOwnerModule, moduleDisabledMessage, ownerModule } from "./module-access.ts";
import { Invalid } from "./errors.ts";
import type { PrChecksNote } from "@canopy/domain";
import { Context, Effect, Layer } from "effect";
import { SqlClient, type SqlError, type Statement } from "effect/sql";
import { queryMethods } from "../diagnostics/query-context.ts";
import { AUTOMATIC_PR_RECIPIENT, automaticPrNotificationsEnabled, WATCH_LINKED } from "./automatic-pr-watches.ts";
import {
  deliverCheckNotes,
  pendingCheckNoteThreads,
  releaseCheckNotes,
  type CheckNoteDelivery,
} from "./pr-check-notes.ts";

/**
 * CI check watches of pull requests linked to a thread (docs/agent-bus.md, "Checki CI"). github/pr-check-watches.ts
 * polls the active ones and judges their checks; this keeps their progress and their notes (pr-check-notes.ts).
 */

export interface PrCheckWatchRow {
  id: string;
  owner_user_id: string;
  thread_id: string;
  pull_request_id: string;
  call_id: string | null;
  notify_on: string[];
  hops: number;
  status: "active" | "ended";
  end_reason: string | null;
  expires_at: Date | null;
  head_sha: string;
  head_seen_at: Date;
  head_changes: number;
  head_changed: boolean;
  seen: Record<string, string>;
  settled: boolean;
  conflicting: boolean;
  created_at: Date;
  ended_at: Date | null;
  /** Joined: the pull request. */
  repository_name: string;
  number: number;
  /** Joined: still linked to the thread, and the thread neither archived nor deleted. */
  linked: boolean;
  thread_open: boolean;
}

export interface NewWatch {
  readonly id: string;
  readonly ownerUserId: string;
  readonly threadId: string;
  readonly pullRequestId: string;
  readonly callId: string;
  readonly notifyOn: readonly string[];
  readonly hops: number;
  readonly expiresAt: Date;
  readonly headSha: string;
  readonly seen: Record<string, string>;
  readonly settled: boolean;
}

export interface WatchProgress {
  readonly headSha: string;
  readonly headSeenAt: Date;
  readonly headChanges: number;
  readonly headChanged: boolean;
  readonly seen: Record<string, string>;
  readonly settled: boolean;
  readonly conflicting?: boolean;
}

/** A note to store with the watch's progress; `end` ends the watch in the same transaction. */
export interface WatchNote {
  readonly body: PrChecksNote;
  readonly wake: boolean;
  readonly hops: number;
  readonly end?: string;
}

type Fx<A> = Effect.Effect<A, SqlError.SqlError | Invalid>;

const SELECT = `
  SELECT w.*, p.repository_name, p.number,
         ${WATCH_LINKED} AS linked, ${AUTOMATIC_PR_RECIPIENT} AS automatic_recipient,
         (t.archived_at IS NULL AND t.deleted_at IS NULL AND t.moved_to IS NULL AND t.purged_at IS NULL) AS thread_open
    FROM pr_check_watches w
    JOIN github_pull_requests p ON p.owner_user_id = w.owner_user_id AND p.id = w.pull_request_id
    JOIN threads t ON t.id = w.thread_id`;

function watchRows(sql: SqlClient.SqlClient, where: Statement.Fragment) {
  return sql<PrCheckWatchRow & { automatic_recipient: string }>`${sql.literal(SELECT)} ${where}`.pipe(
    Effect.map((rows) =>
      isSqlite(sql)
        ? rows.map((row) => ({
            ...row,
            notify_on: JSON.parse(String(row.notify_on)),
            seen: JSON.parse(String(row.seen)),
            head_changed: Boolean(row.head_changed),
            settled: Boolean(row.settled),
            conflicting: Boolean(row.conflicting),
            linked: Boolean(row.linked),
            thread_open: Boolean(row.thread_open),
            created_at: new Date(row.created_at),
            head_seen_at: new Date(row.head_seen_at),
            expires_at: row.expires_at && new Date(row.expires_at),
            ended_at: row.ended_at && new Date(row.ended_at),
          }))
        : rows,
    ),
  );
}

function activeWatches(sql: SqlClient.SqlClient, owner: string, replace: (id: string) => Fx<void>) {
  return Effect.gen(function* () {
    const recipient = sql.literal(AUTOMATIC_PR_RECIPIENT);

    const read = watchRows(
      sql,
      sql`WHERE w.owner_user_id = ${owner} AND w.status = 'active'
        AND ${ownerModule(sql, owner, "threads")}
        AND (w.call_id IS NOT NULL OR t.id<>${recipient} OR ${automaticPrNotificationsEnabled(sql, sql`w.thread_id`)})
        ORDER BY w.created_at, w.id`,
    );

    const rows = yield* read;
    const old = rows.filter((w) => !w.call_id && w.thread_id !== w.automatic_recipient);

    if (!old.length) return rows;

    // Existing installations may have one automatic watch per subagent.
    // Keep the parent's progress if present, otherwise move the oldest watch.
    yield* sql.withTransaction(
      Effect.gen(function* () {
        if (!(yield* lockedOwnerModule(sql, owner, "threads"))) return;

        for (const w of old) {
          const moved =
            yield* sql`UPDATE pr_check_watches SET thread_id=${w.automatic_recipient},updated_at=${databaseNow(sql)}
              WHERE id=${w.id} AND owner_user_id=${owner} AND thread_id=${w.thread_id} AND status='active'
                AND EXISTS (SELECT 1 FROM threads WHERE id=${w.automatic_recipient} AND owner_user_id=${owner})
                AND NOT EXISTS (SELECT 1 FROM pr_check_watches other WHERE other.owner_user_id=${owner}
                  AND other.thread_id=${w.automatic_recipient} AND other.pull_request_id=${w.pull_request_id}
                  AND other.call_id IS NULL AND other.status='active') RETURNING id`;

          if (moved.length)
            yield* sql`UPDATE pr_check_notes SET thread_id=${w.automatic_recipient},turn_id=NULL,updated_at=${databaseNow(sql)}
                WHERE watch_id=${w.id} AND status='waiting'`;
          else yield* replace(w.id);
        }
      }),
    );

    return yield* read;
  });
}

export class PrCheckWatchStore extends Context.Service<
  PrCheckWatchStore,
  {
    /** Stores a watch once per call (a re-sent call gets the first one) and ends the thread's earlier watch of the PR. */
    create(watch: NewWatch): Fx<PrCheckWatchRow | undefined>;
    byCall(callId: string): Fx<PrCheckWatchRow | undefined>;
    /** Active watches of the owner's threads, oldest first. */
    active(ownerUserId: string): Fx<readonly PrCheckWatchRow[]>;
    activeCount(threadId: string): Fx<number>;
    /** The thread's watches: active ones and those that ended in the last day, newest first. */
    ofThread(threadId: string, limit: number): Fx<readonly PrCheckWatchRow[]>;
    progress(owner: string, id: string, progress: WatchProgress): Fx<void>;
    /** Stores a note (and the progress that led to it); the next delivery hands it to the agent. */
    note(owner: string, id: string, progress: WatchProgress, note: WatchNote): Fx<void>;
    /** Ends a watch without a note; `cancelNotes` drops what still waits for delivery. */
    end(owner: string, id: string, reason: string, cancelNotes: boolean): Fx<void>;
    /** The agent stops a watch of its own thread; undefined when the thread has no such watch. */
    cancel(threadId: string, watchId: string): Fx<PrCheckWatchRow | undefined>;
    deliver(owner: string, threadId: string): Fx<CheckNoteDelivery>;
    pendingThreads(owner: string): Fx<string[]>;
    /** A note steer that did not join its turn: its notes wait again. False when none were its. */
    release(steerId: string): Fx<boolean>;
  }
>()("canopy/gateway/PrCheckWatchStore") {
  static readonly layer = Layer.effect(
    PrCheckWatchStore,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const byCall = (callId: string) =>
        watchRows(sql, sql`WHERE w.call_id=${callId}`).pipe(Effect.map((rows) => rows[0]));

      const progress = (owner: string, id: string, p: WatchProgress, note = false) => sql<{ thread_id: string }>`
        UPDATE pr_check_watches SET head_sha = ${p.headSha}, head_seen_at = ${p.headSeenAt}, head_changes = ${p.headChanges},
               head_changed = ${p.headChanged}, seen = ${JSON.stringify(p.seen)}, settled = ${p.settled},
               conflicting = ${p.conflicting ?? false}, updated_at = ${databaseNow(sql)},
               hops = hops + CASE WHEN call_id IS NULL AND ${note} THEN 1 ELSE 0 END
         WHERE id = ${id} AND owner_user_id=${owner} AND status = 'active' AND (call_id IS NOT NULL OR (
           ${automaticPrNotificationsEnabled(sql, sql`pr_check_watches.thread_id`)} AND (
              head_sha IS DISTINCT FROM ${p.headSha} OR settled IS DISTINCT FROM ${p.settled} OR conflicting IS DISTINCT FROM ${p.conflicting ?? false}
              OR ${isSqlite(sql) ? sql`NOT canopy_json_equal(seen,${JSON.stringify(p.seen)})` : sql`seen <> ${JSON.stringify(p.seen)}::jsonb`}
           )))
         RETURNING thread_id`;

      // The thread's pull request list shows active watches: its revision moves when one starts or ends.
      const listChanged = (threadId: string) =>
        sql`UPDATE threads SET pull_request_revision = pull_request_revision + 1 WHERE id = ${threadId}`;

      const end = (owner: string, id: string, reason: string, cancelNotes: boolean) =>
        Effect.gen(function* () {
          const ended = yield* sql<{ thread_id: string; call_id: string | null }>`
            UPDATE pr_check_watches SET status = 'ended', end_reason = ${reason}, ended_at = ${databaseNow(sql)}, updated_at = ${databaseNow(sql)}
             WHERE id = ${id} AND owner_user_id=${owner} AND status = 'active' RETURNING thread_id,call_id`;

          if (ended[0]?.call_id) yield* listChanged(ended[0].thread_id);

          if (cancelNotes)
            yield* sql`UPDATE pr_check_notes SET status = 'cancelled', reason = ${`watch ${reason}`}, updated_at = ${databaseNow(sql)}
                        WHERE watch_id = ${id} AND status = 'waiting'
                          AND EXISTS(SELECT 1 FROM pr_check_watches w WHERE w.id=watch_id AND w.owner_user_id=${owner})`;
        });

      // GitHub reads can outlive a settings change. Fence only the short resulting write.
      const whenEnabled = (owner: string, write: Fx<void>) =>
        sql.withTransaction(
          Effect.flatMap(lockedOwnerModule(sql, owner, "threads"), (enabled) =>
            enabled ? write : Effect.fail(new Invalid(moduleDisabledMessage("threads"))),
          ),
        );

      const store: PrCheckWatchStore["Service"] = {
        create: (w) =>
          sql.withTransaction(
            Effect.gen(function* () {
              if (!(yield* lockedOwnerModule(sql, w.ownerUserId, "threads"))) return;

              const thread =
                yield* sql`SELECT id FROM threads WHERE id=${w.threadId} AND owner_user_id=${w.ownerUserId} ${rowLock(sql)}`;

              if (!thread.length) return;
              const existing = yield* byCall(w.callId);

              if (existing)
                return existing.thread_id === w.threadId && existing.owner_user_id === w.ownerUserId
                  ? existing
                  : undefined;

              const earlier = yield* sql<{ id: string }>`
                SELECT id FROM pr_check_watches WHERE thread_id = ${w.threadId}
                   AND pull_request_id = ${w.pullRequestId} AND status = 'active' AND call_id IS NOT NULL ${rowLock(sql)}`;

              for (const row of earlier) yield* end(w.ownerUserId, row.id, "replaced", true);
              yield* sql`
                INSERT INTO pr_check_watches (id, owner_user_id, thread_id, pull_request_id, call_id, notify_on, hops,
                                              expires_at, head_sha, seen, settled)
                VALUES (${w.id}, ${w.ownerUserId}, ${w.threadId}, ${w.pullRequestId}, ${w.callId},
                        ${isSqlite(sql) ? sql`${JSON.stringify(w.notifyOn)}` : sql`${[...w.notifyOn]}::text[]`}, ${w.hops}, ${w.expiresAt}, ${w.headSha}, ${JSON.stringify(w.seen)},
                        ${w.settled})`;
              yield* listChanged(w.threadId);

              // SAFETY: the row was inserted above in this transaction.
              return (yield* byCall(w.callId))!;
            }),
          ),

        byCall,

        active: (owner) => activeWatches(sql, owner, (id) => end(owner, id, "replaced", true)),

        activeCount: (threadId) =>
          sql<{ count: number }>`
            SELECT CAST(count(*) AS integer) AS count FROM pr_check_watches WHERE thread_id = ${threadId}
              AND status = 'active' AND call_id IS NOT NULL`.pipe(Effect.map((rows) => rows[0]?.count ?? 0)),

        ofThread: (threadId, limit) =>
          watchRows(
            sql,
            sql`WHERE w.thread_id = ${threadId} AND w.call_id IS NOT NULL AND (w.status = 'active' OR w.ended_at > ${secondsFromNow(sql, -86400)})
              ORDER BY w.created_at DESC LIMIT ${limit}`,
          ),

        progress: (owner, id, p) => whenEnabled(owner, progress(owner, id, p).pipe(Effect.asVoid)),

        note: (owner, id, p, note) =>
          whenEnabled(
            owner,
            Effect.gen(function* () {
              const active = yield* progress(owner, id, { ...p, headChanged: false }, true);

              if (!active[0]) return;
              yield* sql`
                INSERT INTO pr_check_notes (id, watch_id, thread_id, body, wake, hops)
                VALUES (${Bun.randomUUIDv7()}, ${id}, ${active[0].thread_id}, ${JSON.stringify(note.body)},
                        ${note.wake}, ${note.hops})`;

              if (note.end) yield* end(owner, id, note.end, false);
            }),
          ),

        end: (owner, id, reason, cancelNotes) => whenEnabled(owner, end(owner, id, reason, cancelNotes)),

        cancel: (threadId, watchId) =>
          sql.withTransaction(
            Effect.gen(function* () {
              const rows = yield* sql<{ owner_user_id: string }>`
                SELECT owner_user_id FROM pr_check_watches WHERE id = ${watchId} AND thread_id = ${threadId}
                  AND call_id IS NOT NULL ${rowLock(sql)}`;

              if (!rows[0]) return undefined;
              yield* end(rows[0].owner_user_id, watchId, "cancelled", true);

              return (yield* watchRows(sql, sql`WHERE w.id=${watchId}`))[0];
            }),
          ),

        deliver: (owner, threadId) => deliverCheckNotes(sql, owner, threadId),
        pendingThreads: (owner) => pendingCheckNoteThreads(sql, owner),
        release: (steerId) => releaseCheckNotes(sql, steerId),
      };

      // Platform notes for agents share the background notes' query family.
      return PrCheckWatchStore.of(queryMethods("background.store", store));
    }),
  );
}
