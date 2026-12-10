import { isSqlite, databaseNow } from "../store/storage-sql.ts";
import { messageTimestamp, jsonRows } from "../sql-values.ts";
import { create } from "@bufbuild/protobuf";
import { ui, type ImportSnapshot } from "@canopy/contracts";
import type { JsonValue } from "@bufbuild/protobuf";
import { Effect, Schema } from "effect";
import type { SqlClient, Statement } from "effect/sql";
import { InvalidError } from "../core/core-context.ts";
import { ownerModule } from "../store/module-access.ts";
import { appendBase } from "./append.ts";
import { admitImport, importTransaction } from "./locks.ts";
import { insertFreshItems } from "./run-items.ts";
import { insertLibraryItems, toUiLibrary, type LibraryRow, type NewLibraryItem } from "./library-store.ts";

/**
 * Runs and items of the CLI import (docs/import.md, "Model danych"); every query is owner-scoped. What changes them
 * is in transitions.ts, each in an importTransaction (locks.ts).
 */

export const ImportTargetJson = Schema.Struct({
  projectId: Schema.String,
  workspaceId: Schema.String,
  worktreeId: Schema.optional(Schema.String),
  cwd: Schema.String,
  mode: Schema.Literals(["native", "history"]),
  cliVersion: Schema.optional(Schema.String),
  sourceAgent: Schema.optional(Schema.String),
  sourceModel: Schema.optional(Schema.String),
  sourceInstance: Schema.optional(Schema.String),
  sourceBranch: Schema.optional(Schema.String),
  archivedAt: Schema.optional(Schema.String),
  sourceCreatedAt: Schema.optional(Schema.String),
  snoozedUntil: Schema.optional(Schema.String),
});

export type ImportTargetJson = typeof ImportTargetJson.Type;

/** ImportSnapshot as an item keeps it (JSON): the import reads, and a copy holds, exactly this. */
export interface StoredSnapshot {
  readonly size: string;
  readonly modifiedMs: string;
  readonly prefixSha256: string;
  readonly historySize?: string;
  readonly historyPrefixSha256?: string;
}

export function storedSnapshot(snapshot: ImportSnapshot | undefined): StoredSnapshot {
  return {
    size: String(snapshot?.size ?? 0n),
    modifiedMs: String(snapshot?.modifiedMs ?? 0n),
    prefixSha256: snapshot?.prefixSha256 ?? "",
    ...(snapshot?.historyPrefixSha256 && {
      historySize: String(snapshot.historySize),
      historyPrefixSha256: snapshot.historyPrefixSha256,
    }),
  };
}

export interface ItemRow {
  readonly id: string;
  readonly run_id: string;
  readonly owner_user_id: string;
  readonly worker_id: string;
  readonly position: number;
  readonly agent_cli: string;
  readonly root_id: string;
  readonly native_id: string;
  readonly source_key: string;
  readonly title: string;
  readonly cwd: string;
  readonly snapshot: StoredSnapshot;
  readonly target: ImportTargetJson;
  readonly status: string;
  readonly cursor: string;
  readonly thread_id: string | null;
  readonly turns: number;
  readonly bytes_total: string;
  readonly bytes_done: string;
  readonly attempts: number;
  readonly error: string | null;
  readonly warnings: readonly string[];
  /** Set for an append to an earlier import's thread (append.ts). */
  readonly base: JsonValue | null;
}

export interface RunRow {
  readonly id: string;
  readonly owner_user_id: string;
  readonly worker_id: string;
  readonly worker_name: string;
  readonly status: string;
  readonly mode: string;
  readonly already_imported: number;
  readonly error: string | null;
  readonly created_at: Date;
  readonly finished_at: Date | null;
  readonly total: number;
  readonly done: number;
  readonly failed: number;
  readonly cancelled: number;
  readonly bytes_total: string;
  readonly bytes_done: string;
  readonly current: string | null;
  readonly library_done: number;
  readonly library_failed: number;
}

/** Runner admission does not need progress aggregates for every imported item. */
export const runnerRun = (sql: SqlClient.SqlClient, owner: string, id: string) =>
  sql<Pick<RunRow, "id" | "status" | "worker_name">>`SELECT r.id,r.status,w.name AS worker_name
    FROM import_runs r JOIN workers w ON w.id=r.worker_id WHERE r.id=${id} AND r.owner_user_id=${owner}
      AND ${ownerModule(sql, owner, "threads")}`;

export interface NewItem {
  readonly agentCli: string;
  readonly rootId: string;
  readonly nativeId: string;
  readonly sourceKey: string;
  readonly title: string;
  readonly cwd: string;
  readonly snapshot: StoredSnapshot;
  readonly target: ImportTargetJson;
  readonly bytes: bigint;
  /** Turns the CLI added after an earlier import: this item continues that item's thread from its cursor. */
  readonly continues?: {
    readonly itemId: string;
    readonly threadId: string;
    readonly cursor: string;
    readonly bytesDone: string;
  };
}

export const createRun = (
  sql: SqlClient.SqlClient,
  run: {
    id: string;
    ownerId: string;
    workerId: string;
    mode: string;
    alreadyImported: number;
    items: readonly NewItem[];
    library?: readonly NewLibraryItem[];
  },
) =>
  // Appends lock the threads they continue and those threads' items (the one they supersede, too).
  importTransaction(sql, { threads: run.items.flatMap((i) => (i.continues ? [i.continues.threadId] : [])) }, () =>
    Effect.gen(function* () {
      yield* sql`INSERT INTO import_runs (id, owner_user_id, worker_id, status, mode, already_imported)
                 VALUES (${run.id}, ${run.ownerId}, ${run.workerId}, 'running', ${run.mode}, ${run.alreadyImported})`;
      yield* insertLibraryItems(sql, run, run.library ?? []);

      if (!run.items.some((item) => item.continues)) {
        yield* insertFreshItems(sql, run, run.items);

        return;
      }

      for (const [position, item] of run.items.entries()) {
        const continues = item.continues;

        if (continues) {
          // With the thread locked, a message sent meanwhile either landed first (the append is refused) or waits.
          const own = yield* sql<{ own: boolean }>`
            SELECT EXISTS (SELECT 1 FROM turns u WHERE u.thread_id = t.id AND u.trigger <> 'import') AS own
              FROM threads t WHERE t.id = ${continues.threadId}`;

          const superseded = yield* sql`
            UPDATE import_items SET status = 'superseded', updated_at = ${databaseNow(sql)}
             WHERE id = ${continues.itemId} AND status = 'done' RETURNING id`;

          if (!own[0] || Boolean(own[0].own) || superseded.length === 0)
            return yield* Effect.fail(new InvalidError("Some of these threads continued in Canopy. Scan again."));
        }

        const base = continues ? yield* appendBase(sql, continues.threadId) : null;

        yield* sql`
          INSERT INTO import_items (id, run_id, owner_user_id, worker_id, position, agent_cli, root_id, native_id, source_key,
                                    title, cwd, snapshot, target, status, bytes_total, thread_id, cursor, bytes_done, base)
          VALUES (${Bun.randomUUIDv7()}, ${run.id}, ${run.ownerId}, ${run.workerId}, ${position},
                  ${item.agentCli}, ${item.rootId}, ${item.nativeId}, ${item.sourceKey}, ${item.title}, ${item.cwd},
                  ${JSON.stringify(item.snapshot)}, ${JSON.stringify(item.target)},
                  ${continues ? "importing" : "pending"}, ${item.bytes}, ${continues?.threadId ?? null},
                  ${continues?.cursor ?? ""}, ${continues?.bytesDone ?? "0"},
                  ${base === null ? null : JSON.stringify(base)})`;
      }
    }),
  ).pipe(admitImport(sql, run.ownerId));

// Summing int64 byte counts directly in SQLite can overflow a signed result even for a valid uint64 total.
function byteSum(sql: SqlClient.SqlClient, column: Statement.Fragment) {
  if (!isSqlite(sql)) return sql`CAST(sum(${column}) AS text)`;

  return sql`coalesce(nullif(ltrim(printf('%lld%09lld',sum((${column})/1000000000)+sum((${column})%1000000000)/1000000000,
    sum((${column})%1000000000)%1000000000),'0'),''),'0')`;
}

export const runs = (sql: SqlClient.SqlClient, ownerId: string, runId?: string) =>
  sql<RunRow>`WITH selected AS MATERIALIZED (
    SELECT r.*, w.name AS worker_name FROM import_runs r JOIN workers w ON w.id = r.worker_id
    WHERE r.owner_user_id = ${ownerId} AND (CAST(${runId ?? null} AS text) IS NULL OR r.id = ${runId ?? null})
    ORDER BY r.created_at DESC LIMIT 50
  )
  SELECT r.*, coalesce(i.total,0) AS total,coalesce(i.done,0) AS done,coalesce(i.failed,0) AS failed,
    coalesce(i.cancelled,0) AS cancelled,coalesce(i.bytes_total,'0') AS bytes_total,coalesce(i.bytes_done,'0') AS bytes_done,
    coalesce(l.library_done,0) AS library_done,coalesce(l.library_failed,0) AS library_failed,
    (SELECT title FROM import_items WHERE run_id = r.id AND status = 'importing' ORDER BY position LIMIT 1) AS current
  FROM selected r LEFT JOIN (
    SELECT run_id,CAST(count(*) AS integer) AS total,
      CAST(count(*) FILTER (WHERE status='done') AS integer) AS done,
      CAST(count(*) FILTER (WHERE status='failed') AS integer) AS failed,
      CAST(count(*) FILTER (WHERE status='cancelled') AS integer) AS cancelled,
      ${byteSum(sql, sql`CASE WHEN status='cancelled' THEN 0 ELSE bytes_total END`)} AS bytes_total,
      ${byteSum(sql, sql`CASE WHEN status='done' THEN bytes_total ELSE bytes_done END`)} AS bytes_done
    FROM import_items WHERE run_id IN (SELECT id FROM selected) GROUP BY run_id
  ) i ON i.run_id=r.id LEFT JOIN (
    SELECT run_id,CAST(count(*) FILTER (WHERE status='done') AS integer) AS library_done,
      CAST(count(*) FILTER (WHERE status='failed') AS integer) AS library_failed
    FROM import_library_items WHERE run_id IN (SELECT id FROM selected) GROUP BY run_id
  ) l ON l.run_id=r.id ORDER BY r.created_at DESC`;

export type UiItemRow = Pick<
  ItemRow,
  | "id"
  | "agent_cli"
  | "title"
  | "status"
  | "thread_id"
  | "error"
  | "turns"
  | "bytes_total"
  | "bytes_done"
  | "warnings"
  | "cwd"
> & { readonly target: Pick<ImportTargetJson, "mode"> };

/** UI polling never decodes snapshots, append bases or resumable source cursors. */
export const itemSummaries = (sql: SqlClient.SqlClient, runId: string) =>
  sql<UiItemRow>`SELECT id, agent_cli, title, status, thread_id, error, turns, CAST(bytes_total AS text) AS bytes_total, CAST(bytes_done AS text) AS bytes_done, warnings, cwd,
    ${isSqlite(sql) ? sql`json_object('mode',target->>'mode')` : sql`jsonb_build_object('mode', target->'mode')`} AS target FROM import_items WHERE run_id = ${runId} ORDER BY position`.pipe(
    Effect.map(jsonRows(sql, "warnings", "target")),
  );

const itemColumns = (
  sql: SqlClient.SqlClient,
) => sql`id,run_id,owner_user_id,worker_id,position,agent_cli,root_id,native_id,source_key,title,cwd,snapshot,target,status,cursor,
  thread_id,turns,CAST(bytes_total AS text) AS bytes_total,CAST(bytes_done AS text) AS bytes_done,attempts,error,warnings,base`;

export const items = (sql: SqlClient.SqlClient, runId: string) =>
  sql<ItemRow>`SELECT ${itemColumns(sql)} FROM import_items WHERE run_id = ${runId} ORDER BY position`.pipe(
    Effect.map(jsonRows(sql, "snapshot", "target", "warnings", "base")),
  );

export const nextItem = (sql: SqlClient.SqlClient, runId: string) =>
  sql<ItemRow>`SELECT ${itemColumns(sql)} FROM import_items WHERE run_id = ${runId} AND status IN ('importing', 'pending')
               ORDER BY status = 'importing' DESC, position LIMIT 1`.pipe(
    Effect.map(jsonRows(sql, "snapshot", "target", "warnings", "base")),
  );

export const setRunStatus = (sql: SqlClient.SqlClient, runId: string, status: string, error: string | null = null) =>
  sql`UPDATE import_runs SET status = ${status}, error = ${error}, updated_at = ${databaseNow(sql)},
             finished_at = CASE WHEN ${status} IN ('completed', 'failed', 'cancelled', 'undone') THEN ${databaseNow(sql)} END
       WHERE id = ${runId}`;

/** Live imports of this owner on a worker, by `${agent_cli}:${native_id}` (a deleted thread frees its source). */
export interface KnownSourceRow {
  readonly id: string;
  readonly agent_cli: string;
  readonly native_id: string;
  readonly root_id: string;
  readonly thread_id: string | null;
  readonly status: string;
  readonly bytes_done: string;
  readonly cursor: string;
  readonly target: ImportTargetJson;
  /** The thread took turns in Canopy: its copy and the CLI's file went separate ways. */
  readonly own_turns: boolean;
}

export const knownSources = (sql: SqlClient.SqlClient, ownerId: string, workerId: string) =>
  sql<KnownSourceRow>`
    SELECT i.id, i.agent_cli, i.native_id, i.root_id, i.thread_id, i.status, CAST(i.bytes_done AS text) AS bytes_done, i.cursor, i.target,
           EXISTS (SELECT 1 FROM turns u WHERE u.thread_id = i.thread_id AND u.trigger <> 'import') AS own_turns
      FROM import_items i
      LEFT JOIN threads t ON t.id = i.thread_id
     WHERE i.owner_user_id = ${ownerId} AND i.worker_id = ${workerId}
       AND i.status IN ('pending', 'importing', 'done', 'failed') AND (t.id IS NULL OR t.deleted_at IS NULL)`.pipe(
    Effect.map(jsonRows(sql, "target")),
  );

export function toUiRun(
  row: RunRow,
  rows: readonly UiItemRow[] = [],
  library: readonly LibraryRow[] = [],
): ui.ImportRun {
  return create(ui.ImportRunSchema, {
    id: row.id,
    workerId: row.worker_id,
    workerName: row.worker_name,
    status: row.status,
    mode: row.mode,
    createdAt: messageTimestamp(row.created_at),
    ...(row.finished_at && { finishedAt: messageTimestamp(row.finished_at) }),
    total: row.total,
    done: row.done,
    failed: row.failed,
    cancelled: row.cancelled,
    alreadyImported: row.already_imported,
    bytesTotal: BigInt(row.bytes_total),
    bytesDone: BigInt(row.bytes_done),
    error: row.error ?? "",
    current: row.current ?? "",
    library: library.map(toUiLibrary),
    items: rows.map((i) =>
      create(ui.ImportItemSchema, {
        id: i.id,
        agentCli: i.agent_cli,
        title: i.title,
        status: i.status,
        threadId: i.thread_id ?? "",
        error: i.error ?? "",
        turns: i.turns,
        bytesTotal: BigInt(i.bytes_total),
        bytesDone: BigInt(i.status === "done" ? i.bytes_total : i.bytes_done),
        warnings: [...i.warnings],
        cwd: i.cwd,
        continueMode: i.target.mode,
      }),
    ),
  });
}
