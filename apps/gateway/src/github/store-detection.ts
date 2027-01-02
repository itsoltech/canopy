import { githubRows } from "./storage.ts";
import { isSqlite, rowLock, databaseNow, secondsFromNow, threadEventPayloads } from "../store/storage-sql.ts";
import { ownerModule } from "../store/module-access.ts";
import { branchDiscoveryOwnerSql } from "../store/pr-branch-ownership.ts";
import { fromJsonString, toJson } from "@bufbuild/protobuf";
import { GitPrContextSchema, type GitPrContext } from "@canopy/contracts";
import { Code, ConnectError } from "@connectrpc/connect";
import { Effect, Schema } from "effect";
import type { SqlClient } from "effect/sql";
import { projectConnectorAccess } from "../connectors/project-access.ts";

export interface DetectionThread {
  thread_id: string;
  worker_id: string;
  cwd: string;
  git_origin: string;
  event_seq: bigint;
  requested: bigint;
  active_until: Date;
  cursors: Schema.JsonObject;
  branch_discovery: boolean;
}

export interface ContextRow {
  id: bigint;
  context: Schema.JsonObject;
}

/** Durable scheduling and watermarks are separate from ingest and its ACK transaction. */
export function githubDetectionStore(sql: SqlClient.SqlClient) {
  return {
    cleanupRepositoryGrants: (owner: string, project: string, name: string) =>
      sql<{ id: string; revision: string }>`
      SELECT a.id,CAST(a.revision AS TEXT) AS revision FROM connector_accounts a
      WHERE a.owner_user_id=${owner} AND a.connector_type='github_repository' AND a.status='connected'
        AND (lower(a.github_repository_name)=lower(${name}) OR EXISTS (
          SELECT 1 FROM github_installation_repositories r WHERE r.owner_user_id=a.owner_user_id
            AND r.account_id=a.github_account_id AND r.repository_id=a.github_repository_id AND lower(r.full_name)=lower(${name})))
        AND ${projectConnectorAccess(sql, owner, project, { id: sql`a.id`, allProjects: false })}
      ORDER BY a.id`,
    detectionCleanupGrant: (owner: string, account: string, projectId: string, revision: bigint) => sql`
      SELECT a.id FROM connector_accounts a WHERE a.owner_user_id=${owner} AND a.id=${account}
      AND a.connector_type='github' AND a.status='connected' AND a.revision=CAST(${revision} AS BIGINT)
      AND ${projectConnectorAccess(sql, owner, projectId, { id: sql`a.id`, allProjects: sql`a.all_projects` })}`,
    detectionSeed: (owner: string) => sql`INSERT INTO github_detection_jobs(owner_user_id,thread_id)
      SELECT t.owner_user_id,t.id FROM threads t WHERE t.owner_user_id=${owner} AND t.worker_id IS NOT NULL
      AND ${sql.literal(branchDiscoveryOwnerSql("t"))}
      ON CONFLICT DO NOTHING`,
    detectionRequest: (owner: string, id: string, branchOnly = false) =>
      sql<{ thread_id: string }>`INSERT INTO github_detection_jobs(owner_user_id,thread_id,active_until)
      SELECT t.owner_user_id,t.id,${secondsFromNow(sql, 900)} FROM threads t
      WHERE t.owner_user_id=${owner} AND t.id=${id} AND t.deleted_at IS NULL AND t.archived_at IS NULL
        ${branchOnly ? sql`AND ${sql.literal(branchDiscoveryOwnerSql("t"))}` : sql``}
      ON CONFLICT(owner_user_id,thread_id) DO UPDATE SET next_at=${isSqlite(sql) ? sql`min` : sql`least`}(github_detection_jobs.next_at,${databaseNow(sql)}),
      active_until=excluded.active_until,requested=github_detection_jobs.requested+1
      RETURNING thread_id`,
    detectionClaim: (owner: string, lease: string) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const job =
            (yield* sql<DetectionThread>`SELECT j.thread_id,t.worker_id,t.cwd,w.git_origin,j.event_seq,j.requested,j.active_until,j.cursors,
        ${sql.literal(branchDiscoveryOwnerSql("t"))} AS branch_discovery
        FROM github_detection_jobs j JOIN threads t ON t.owner_user_id=j.owner_user_id AND t.id=j.thread_id
        JOIN project_workspaces w ON w.id=t.workspace_id
        WHERE j.owner_user_id=${owner} AND ${ownerModule(sql, owner, "threads")} AND j.next_at<=${databaseNow(sql)}
        AND (j.lease_until IS NULL OR j.lease_until<${databaseNow(sql)}) AND t.archived_at IS NULL AND t.deleted_at IS NULL
        ORDER BY j.next_at,j.thread_id LIMIT 1 ${rowLock(sql, sql`FOR UPDATE OF j SKIP LOCKED`)}`.pipe(
              githubRows(sql),
            ))[0];

          if (!job) return [];
          yield* sql`UPDATE github_detection_jobs SET lease_id=${lease},lease_until=${secondsFromNow(sql, 120)}
        WHERE owner_user_id=${owner} AND thread_id=${job.thread_id}`;

          return [job];
        }),
      ),
    detectionFinish: (
      owner: string,
      id: string,
      lease: string,
      seq: bigint,
      detail: string,
      cursors: Readonly<Record<string, number>>,
      requested: bigint,
      more: boolean,
      branchDiscovery = false,
    ) =>
      sql`UPDATE github_detection_jobs AS j SET event_seq=${isSqlite(sql) ? sql`max` : sql`greatest`}(event_seq,CAST(${seq} AS BIGINT)),detail=${detail},cursors=${JSON.stringify(cursors)},lease_id=NULL,lease_until=NULL,
      next_at=CASE
        WHEN EXISTS(SELECT 1 FROM threads t WHERE t.owner_user_id=j.owner_user_id AND t.id=j.thread_id AND (t.archived_at IS NOT NULL OR t.deleted_at IS NOT NULL)) THEN 'infinity'
        WHEN requested<>CAST(${requested} AS BIGINT) OR ${more} THEN ${secondsFromNow(sql, 1)}
        WHEN (${branchDiscovery} AND active_until>${databaseNow(sql)}) OR EXISTS(SELECT 1 FROM turns u WHERE u.thread_id=j.thread_id AND u.status IN ('running','queued'))
        THEN ${secondsFromNow(sql, 240 + Math.random() * 120)} ELSE 'infinity'  END
      WHERE owner_user_id=${owner} AND thread_id=${id} AND lease_id=${lease}
        AND ${ownerModule(sql, owner, "threads")}`,
    detectionDetail: (owner: string, id: string) =>
      sql<{ detail: string }>`SELECT detail FROM github_detection_jobs
      WHERE owner_user_id=${owner} AND thread_id=${id}`,
    detectionContext: (owner: string, id: string, before = new Date()) =>
      sql<ContextRow>`SELECT id,context FROM github_git_contexts
      WHERE owner_user_id=${owner} AND thread_id=${id} AND observed_at<=${before} ORDER BY id DESC LIMIT 1`.pipe(
        githubRows(sql),
      ),
    detectionSaveContext: (owner: string, id: string, cwd: string, context: GitPrContext, lease?: string) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const [current] = yield* sql<{ id: string; archived_at: Date | null }>`SELECT id, archived_at FROM threads
            WHERE owner_user_id=${owner} AND id=${id} AND cwd=${cwd} AND deleted_at IS NULL
            ${rowLock(sql, sql`FOR NO KEY UPDATE`)}`.pipe(githubRows(sql));

          if (!current)
            return yield* Effect.fail(
              new ConnectError("The thread’s checkout changed. Refresh and retry.", Code.Aborted),
            );

          if (current.archived_at) return undefined;

          if (lease) {
            const valid =
              yield* sql`SELECT 1 FROM github_detection_jobs WHERE owner_user_id=${owner} AND thread_id=${id}
              AND lease_id=${lease} AND lease_until>${databaseNow(sql)}`;

            if (!valid.length)
              return yield* Effect.fail(
                new ConnectError("The thread’s checkout changed. Refresh and retry.", Code.Aborted),
              );
          }

          const previous = (yield* sql<ContextRow>`SELECT id,context FROM github_git_contexts
        WHERE owner_user_id=${owner} AND thread_id=${id} ORDER BY id DESC LIMIT 1`.pipe(githubRows(sql)))[0];

          const json = JSON.stringify(toJson(GitPrContextSchema, context));

          if (
            previous &&
            JSON.stringify(
              toJson(GitPrContextSchema, fromJsonString(GitPrContextSchema, JSON.stringify(previous.context))),
            ) === json
          )
            return previous;

          const saved = (yield* sql<ContextRow>`INSERT INTO github_git_contexts(owner_user_id,thread_id,context)
        VALUES (${owner},${current.id},${json}) RETURNING id,context`.pipe(githubRows(sql)))[0]!;

          yield* sql`UPDATE threads SET pull_request_revision=pull_request_revision+1 WHERE owner_user_id=${owner} AND id=${id}`;

          return saved;
        }),
      ),
    detectionEvents: (owner: string, id: string, seq: bigint) => detectionEvents(sql, owner, id, seq),
  };
}

function detectionEvents(sql: SqlClient.SqlClient, owner: string, id: string, seq: bigint) {
  // Materialize one payload at a time so SQLite unpacks it once for all JSON paths.
  return sql<{
    seq: bigint;
    output_hex: string;
    occurred_at: Date;
  }>`SELECT e.seq,${isSqlite(sql) ? sql`min` : sql`least`}(e.occurred_at,e.recorded_at) AS occurred_at,${
    isSqlite(sql)
      ? sql`(WITH decoded(payload) AS MATERIALIZED (SELECT e.payload)
        SELECT lower(hex(substr(CAST(CASE
          WHEN payload->>'$.itemCompleted.item.status'='ITEM_STATUS_COMPLETED' THEN CASE
            WHEN coalesce(payload->'$.itemCompleted.item.toolCall.isError','false') IN ('false','"false"','null')
              AND payload->'$.itemCompleted.item.toolCall' IS NOT NULL
              THEN coalesce(payload->>'$.itemCompleted.item.toolCall.output','')
            WHEN coalesce(CAST(payload->>'$.itemCompleted.item.commandExecution.exitCode' AS TEXT),'0')='0'
              AND payload->'$.itemCompleted.item.commandExecution' IS NOT NULL
              THEN coalesce(payload->>'$.itemCompleted.item.commandExecution.output','')
            ELSE '' END ELSE '' END AS BLOB),1,65536))) FROM decoded)`
      : sql`encode(substring(convert_to(CASE
      WHEN e.payload#>>'{itemCompleted,item,status}'='ITEM_STATUS_COMPLETED' THEN CASE
        WHEN coalesce(e.payload#>>'{itemCompleted,item,toolCall,isError}','false')='false'
          AND e.payload#>'{itemCompleted,item,toolCall}' IS NOT NULL
          THEN coalesce(e.payload#>>'{itemCompleted,item,toolCall,output}','')
        WHEN coalesce(e.payload#>>'{itemCompleted,item,commandExecution,exitCode}','0')='0'
          AND e.payload#>'{itemCompleted,item,commandExecution}' IS NOT NULL
          THEN coalesce(e.payload#>>'{itemCompleted,item,commandExecution,output}','')
        ELSE '' END ELSE '' END,'UTF8') FOR 65536),'hex')`
  } AS output_hex FROM ${threadEventPayloads(sql)} e
      JOIN threads t ON t.id=e.thread_id WHERE t.owner_user_id=${owner} AND t.id=${id}
      AND e.seq>CAST(${seq} AS BIGINT) AND e.kind IN ('item_completed','turn_finished') ORDER BY e.seq LIMIT 20`.pipe(
    githubRows(sql),
  );
}
