import { checkCheckoutAvailable } from "../store/checkout-commands.ts";
import { withSqliteContext } from "@canopy/db/sqlite-client";
import { transferRows } from "./rows.ts";
import { databaseNow, isSqlite, rowLock, uuidSet } from "../store/storage-sql.ts";
import { create } from "@bufbuild/protobuf";
import { timestampNow } from "@bufbuild/protobuf/wkt";
import { NoticeLevel, ThreadEventSchema } from "@canopy/contracts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { insertEvent } from "../store/ingest-events.ts";
import { Invalid } from "../store/errors.ts";
import { familyBlocker } from "./fences.ts";
import type { WorktreeAttempt } from "./runner.ts";

/** Durable records of thread transfers between workers of this gateway (docs/thread-transfers.md). */

type Sql = SqlClient.SqlClient;

export interface SessionPlan {
  threadId: string;
  provider: string;
  providerThreadId: string;
  sourceProfileId: string;
  sourceBindingId?: string;
  bindOnTarget?: boolean;
  targetProfileId: string;
}

export interface TransferRow {
  owner_user_id: string;
  id: string;
  thread_id: string;
  family: string[];
  source_worker_id: string;
  target_worker_id: string;
  source_workspace_id: string;
  target_workspace_id: string;
  source_cwd: string;
  source_worktree_id: string | null;
  target_cwd: string | null;
  target_worktree_id: string | null;
  worktree_attempts: WorktreeAttempt[];
  sessions: SessionPlan[];
  local_files: string[];
  expected_head: string;
  branch: string;
  state: "preparing" | "prepared" | "committed" | "done" | "aborted";
  phase: string;
  bytes: string;
  total_bytes: string;
  error: string;
  frozen_schedules: { id: string; status: string; next_run_at: string | null }[];
  cleanup_pending: boolean;
  created_at: Date;
}

/** The main thread and its side threads, all in the main thread's folder; or why they can't move together. */
export function familyOf(sql: Sql, owner: string, threadId: string) {
  return Effect.gen(function* () {
    const rows = yield* sql<{
      id: string;
      kind: string;
      cwd: string | null;
      worktree_id: string | null;
      root_thread_id: string;
      worker_id: string | null;
      workspace_id: string | null;
      provider: string;
      provider_profile_id: string | null;
      provider_thread_id: string | null;
      provider_binding_id: string | null;
    }>`SELECT t.id, t.kind, t.cwd, t.worktree_id, t.root_thread_id, t.worker_id, t.workspace_id, t.provider,
        t.provider_profile_id, t.provider_thread_id,t.provider_binding_id
      FROM threads t JOIN threads main ON main.id = ${threadId} AND t.root_thread_id = main.root_thread_id
      WHERE main.owner_user_id = ${owner} AND t.owner_user_id = ${owner} AND t.deleted_at IS NULL
      ORDER BY t.depth, t.id`;

    const main = rows.find((r) => r.id === threadId);

    if (!main) return yield* Effect.fail(new Invalid("thread not found"));

    if (main.kind !== "main")
      return yield* Effect.fail(new Invalid("Move the main thread; its side threads go with it."));

    if (rows.some((r) => r.cwd !== main.cwd || r.worktree_id !== main.worktree_id || r.worker_id !== main.worker_id))
      return yield* Effect.fail(new Invalid("Side threads in other folders can't move with this thread yet."));

    return { main, family: rows };
  });
}

/** Freezes the family and records the transfer; refuses when it is busy. */
export function freezeTransfer(
  input: Omit<
    TransferRow,
    | "state"
    | "phase"
    | "bytes"
    | "total_bytes"
    | "error"
    | "frozen_schedules"
    | "created_at"
    | "target_cwd"
    | "target_worktree_id"
    | "worktree_attempts"
    | "cleanup_pending"
  >,
) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return yield* sql.withTransaction(
      Effect.gen(function* () {
        // The main thread first: a side thread joins under its parent's lock, so after this the family is fixed.
        yield* sql`SELECT id FROM threads WHERE id = ${input.thread_id} ${rowLock(sql)}`;
        yield* sql`SELECT id FROM threads WHERE root_thread_id = ${input.thread_id} AND deleted_at IS NULL ORDER BY id ${rowLock(sql)}`;
        yield* checkCheckoutAvailable(sql, input.source_worker_id, input.source_cwd);
        const blocked = yield* familyBlocker(sql, input.owner_user_id, input.family);

        if (blocked) return yield* Effect.fail(new Invalid(blocked));

        if (!(yield* samePlan(sql, input)))
          return yield* Effect.fail(new Invalid("The thread changed. Review the move again."));

        const schedules = yield* sql<{
          id: string;
          status: string;
          next_run_at: string | null;
        }>`SELECT id, status, next_run_at FROM schedules WHERE thread_id IN (${uuidSet(sql, input.family)}) AND status IN ('active','paused')
          ORDER BY id ${rowLock(sql)}`;

        yield* sql`UPDATE schedules SET status = 'paused', next_run_at = NULL, lease_owner = NULL, lease_until = NULL,
          updated_at = ${databaseNow(sql)} WHERE id IN (${uuidSet(
            sql,
            schedules.map((s) => s.id),
          )})`;
        yield* sql`INSERT INTO thread_transfers(owner_user_id,id,thread_id,family,source_worker_id,target_worker_id,
            source_workspace_id,target_workspace_id,source_cwd,source_worktree_id,sessions,local_files,expected_head,
            branch,state,phase,frozen_schedules)
          VALUES (${input.owner_user_id},${input.id},${input.thread_id},${isSqlite(sql) ? JSON.stringify(input.family) : sql`${input.family}::uuid[]`},${input.source_worker_id},${input.target_worker_id},${input.source_workspace_id},${input.target_workspace_id},${input.source_cwd},${input.source_worktree_id},${JSON.stringify(input.sessions)},
            ${JSON.stringify(input.local_files)},${input.expected_head},${input.branch},'preparing','freezing',${JSON.stringify(schedules)})`;
        yield* sql`UPDATE threads SET transfer_pending_id = ${input.id} WHERE id IN (${uuidSet(sql, input.family)})`;
      }),
    );
  });
}

/** Read again under the family's locks: the same threads, in the same folder, with the same sessions. */
function samePlan(
  sql: Sql,
  input: Pick<
    TransferRow,
    "owner_user_id" | "thread_id" | "family" | "sessions" | "source_worker_id" | "source_cwd" | "source_worktree_id"
  >,
) {
  return Effect.gen(function* () {
    const rows = yield* sql<{
      id: string;
      worker_id: string | null;
      cwd: string | null;
      worktree_id: string | null;
      provider: string;
      provider_profile_id: string | null;
      provider_thread_id: string | null;
      provider_binding_id: string | null;
    }>`SELECT id, worker_id, cwd, worktree_id, provider, provider_profile_id, provider_thread_id,provider_binding_id FROM threads
      WHERE root_thread_id = ${input.thread_id} AND owner_user_id = ${input.owner_user_id} AND deleted_at IS NULL`;

    return (
      rows.some((r) => r.id === input.thread_id) &&
      rows.length === input.family.length &&
      rows.every((r) => {
        const plan = input.sessions.find((p) => p.threadId === r.id);

        return (
          plan !== undefined &&
          r.worker_id === input.source_worker_id &&
          r.cwd === input.source_cwd &&
          r.worktree_id === input.source_worktree_id &&
          r.provider === plan.provider &&
          r.provider_thread_id === plan.providerThreadId &&
          (r.provider_binding_id ?? "") === (plan.sourceBindingId ?? "") &&
          (r.provider_profile_id ?? "") === plan.sourceProfileId
        );
      })
    );
  });
}

export function loadTransfer(owner: string, id: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const [row] = yield* transferRows(sql, sql` owner_user_id = ${owner} AND id = ${id}`);

    return row;
  });
}

/** Transfers a restart interrupted: preparing ones roll back, committed ones finish, aborted ones finish cleaning up. */
export function unfinishedTransfers(owner: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return yield* transferRows(
      sql,
      sql` owner_user_id = ${owner}
        AND (state IN ('preparing','prepared','committed') OR (state = 'aborted' AND cleanup_pending))`,
    );
  });
}

/** A worktree the move is about to create on the target. */
export function reserveTargetWorktree(id: string, attempt: WorktreeAttempt) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE thread_transfers SET worktree_attempts = ${isSqlite(sql) ? sql`json_insert(worktree_attempts,'$[#]',json(${JSON.stringify(attempt)}))` : sql`worktree_attempts || ${JSON.stringify([attempt])}::jsonb`}, updated_at = ${databaseNow(sql)}
      WHERE id = ${id} AND state = 'preparing'`;
  });
}

export function cleanedUp(id: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE thread_transfers SET cleanup_pending = false, updated_at = ${databaseNow(sql)} WHERE id = ${id}`;
  });
}

export function transferProgress(id: string, progress: { phase?: string; bytes?: bigint; totalBytes?: bigint }) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE thread_transfers SET phase = coalesce(${progress.phase ?? null}, phase), bytes = coalesce(${progress.bytes?.toString() ?? null}, bytes),
        total_bytes = coalesce(${progress.totalBytes?.toString() ?? null}, total_bytes), updated_at = ${databaseNow(sql)} WHERE id = ${id} AND state = 'preparing'`;
  });
}

export function preparedTransfer(id: string, target: { cwd: string; worktreeId: string }) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const rows =
      yield* sql`UPDATE thread_transfers SET state = 'prepared', phase = 'switching', target_cwd = ${target.cwd}, target_worktree_id = ${target.worktreeId},
        updated_at = ${databaseNow(sql)} WHERE id = ${id} AND state = 'preparing' RETURNING id`;

    if (!rows.length) return yield* Effect.fail(new Invalid("The move was cancelled."));
  });
}

export function recordTargetWorktree(id: string, cwd: string, worktreeId: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE thread_transfers SET target_cwd = ${cwd}, target_worktree_id = ${worktreeId}, updated_at = ${databaseNow(sql)}
      WHERE id = ${id} AND state = 'preparing'`;
  });
}

function restoreSchedules(sql: Sql, row: TransferRow) {
  return Effect.forEach(
    row.frozen_schedules,
    (s) =>
      sql`UPDATE schedules SET status = ${s.status}, next_run_at = ${s.next_run_at}, updated_at = ${databaseNow(sql)} WHERE id = ${s.id} AND status = 'paused'`,
  );
}

/** Rolls back a transfer that did not commit: the family stays on its worker, as it was. */
export function abortTransfer(row: TransferRow, error: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const [locked] = yield* sql<{
          state: string;
        }>`SELECT state FROM thread_transfers WHERE id = ${row.id} ${rowLock(sql)}`;

        if (locked?.state !== "preparing" && locked?.state !== "prepared") return false;
        yield* sql`UPDATE threads SET transfer_pending_id = NULL WHERE id IN (${uuidSet(sql, row.family)}) AND transfer_pending_id = ${row.id}`;
        yield* restoreSchedules(sql, row);
        yield* sql`UPDATE thread_transfers SET state = 'aborted', error = ${error.slice(0, 500)}, cleanup_pending = true, updated_at = ${databaseNow(sql)}
          WHERE id = ${row.id}`;

        return true;
      }),
    );
  });
}

/**
 * The cut-over, in one transaction: the family's placement becomes the target's new worktree and instance, the
 * schedules resume and the next turn hears where the thread is now. Returns the stored notice events.
 */
export function commitTransfer(row: TransferRow, names: { from: string; to: string }) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const [locked] = yield* sql<{
          state: string;
        }>`SELECT state FROM thread_transfers WHERE id = ${row.id} ${rowLock(sql)}`;

        if (locked?.state !== "prepared") return yield* Effect.fail(new Invalid("The move was cancelled."));

        if (!isSqlite(sql)) yield* sql`SELECT set_config('canopy.thread_transfer', ${row.id}, true)`;
        const note = `[canopy] This thread moved from ${names.from} (${row.source_cwd}) to ${names.to} (${row.target_cwd}). Paths in earlier messages refer to the old folder; use the new one.`;

        for (const plan of row.sessions) {
          const update = sql`UPDATE threads SET worker_id = ${row.target_worker_id}, workspace_id = ${row.target_workspace_id}, cwd = ${row.target_cwd}, worktree_id = ${row.target_worktree_id},
              provider_profile_id = nullif(${plan.targetProfileId}, ''), provider_binding_id=CASE WHEN ${plan.bindOnTarget ?? false} THEN ${row.id} ELSE provider_binding_id END, transfer_pending_id = NULL, last_seq = last_seq + 1,
              pull_request_revision = pull_request_revision + 1,
              settings = ${isSqlite(sql) ? sql`json_set(settings,'$.branchNote',${note})` : sql`jsonb_set(settings,'{branchNote}',to_jsonb(${note}::text))`}
            WHERE id = ${plan.threadId} AND transfer_pending_id = ${row.id} RETURNING id`;

          const changed = yield* isSqlite(sql)
            ? withSqliteContext(sql, "canopy.thread_transfer", row.id, update)
            : update;

          if (!changed.length) return yield* Effect.fail(new Invalid("The thread changed. Review the move again."));
        }

        yield* restoreSchedules(sql, row);
        // Thread secrets are files on the old worker: the agent asks for them again there.
        yield* sql`UPDATE thread_secrets SET status = 'expired', ciphertext = NULL, key_id = NULL, file_path = NULL,
            revision = revision + 1 WHERE thread_id IN (${uuidSet(sql, row.family)}) AND status IN ('pending','saved')`;

        for (const id of row.family) {
          yield* sql`INSERT INTO github_git_contexts(owner_user_id,thread_id,context) VALUES(${row.owner_user_id},${id},'{}')`;
        }

        yield* sql`UPDATE thread_transfers SET state = 'committed', phase = 'releasing', updated_at = ${databaseNow(sql)} WHERE id = ${row.id}`;

        return yield* notices(sql, row, names);
      }),
    );
  });
}

function notices(sql: Sql, row: TransferRow, names: { from: string; to: string }) {
  return Effect.gen(function* () {
    const stored = [];

    const seqs = yield* sql<{
      id: string;
      last_seq: string;
    }>`SELECT id, CAST(last_seq AS TEXT) AS last_seq FROM threads WHERE id IN (${uuidSet(sql, row.family)})`;

    for (const thread of seqs) {
      const event = create(ThreadEventSchema, {
        eventId: Bun.randomUUIDv7(),
        threadId: thread.id,
        occurredAt: timestampNow(),
        body: {
          case: "notice",
          value: {
            level: NoticeLevel.INFO,
            code: "transferred",
            message: `Moved from ${names.from} to ${names.to}`,
            dataJson: JSON.stringify({ transfer_id: row.id }),
          },
        },
      });

      const seq = BigInt(thread.last_seq);
      yield* insertEvent(sql, thread.id, seq, event, "gateway");
      stored.push({ threadId: thread.id, seq, event });
    }

    return stored;
  });
}

export function finishTransfer(id: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE thread_transfers SET state = 'done', phase = '', updated_at = ${databaseNow(sql)} WHERE id = ${id} AND state = 'committed'`;
  });
}
