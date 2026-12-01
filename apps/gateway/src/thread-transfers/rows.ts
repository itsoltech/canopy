import { Effect, Schema } from "effect";
import type { SqlClient, Statement } from "effect/sql";
import { isSqlite } from "../store/storage-sql.ts";
import type { TransferRow } from "./store.ts";

const strings = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.mutable(Schema.Array(Schema.String))));

const session = Schema.Struct({
  threadId: Schema.String,
  provider: Schema.String,
  providerThreadId: Schema.String,
  sourceProfileId: Schema.String,
  sourceBindingId: Schema.optionalKey(Schema.String),
  bindOnTarget: Schema.optionalKey(Schema.Boolean),
  targetProfileId: Schema.String,
});

const worktree = Schema.Struct({
  id: Schema.String,
  commandId: Schema.String,
  branch: Schema.String,
  head: Schema.String,
});

const schedule = Schema.Struct({ id: Schema.String, status: Schema.String, next_run_at: Schema.NullOr(Schema.String) });
const sessions = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.mutable(Schema.Array(session))));
const worktrees = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.mutable(Schema.Array(worktree))));
const schedules = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.mutable(Schema.Array(schedule))));

type Stored = Omit<
  TransferRow,
  "family" | "worktree_attempts" | "sessions" | "local_files" | "frozen_schedules" | "cleanup_pending" | "created_at"
> & {
  family: string;
  worktree_attempts: string;
  sessions: string;
  local_files: string;
  frozen_schedules: string;
  cleanup_pending: number;
  created_at: string;
};

export function transferRows(sql: SqlClient.SqlClient, where: Statement.Fragment) {
  const query = sql`SELECT owner_user_id,id,thread_id,family,source_worker_id,target_worker_id,source_workspace_id,
    target_workspace_id,source_cwd,source_worktree_id,target_cwd,target_worktree_id,worktree_attempts,
    sessions,local_files,expected_head,branch,state,phase,CAST(bytes AS TEXT) AS bytes,
    CAST(total_bytes AS TEXT) AS total_bytes,error,frozen_schedules,cleanup_pending,created_at
    FROM thread_transfers WHERE ${where}`;

  if (!isSqlite(sql)) return sql<TransferRow>`${query}`;

  return sql<Stored>`${query}`.pipe(
    Effect.map((rows) =>
      rows.map((r): TransferRow => ({
        ...r,
        family: strings(r.family),
        worktree_attempts: worktrees(r.worktree_attempts),
        sessions: sessions(r.sessions),
        local_files: strings(r.local_files),
        frozen_schedules: schedules(r.frozen_schedules),
        cleanup_pending: Boolean(r.cleanup_pending),
        created_at: new Date(r.created_at),
      })),
    ),
  );
}
