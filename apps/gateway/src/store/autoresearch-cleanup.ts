import { Effect } from "effect";
import { SqlClient, type Statement } from "effect/sql";
import { isSqlite, textSet, uuidSet } from "./storage-sql.ts";

export const cleanupPageSize = 32;

export type CleanupRow = {
  cursor: string;
  project: string;
  worker: string;
  root: string;
  kind: "asset" | "scenario";
  resource: string;
  bytes: number;
};

// Use the same inventory when queuing a deletion and checking for surviving references.
// Only the coordinator and the worker which produced an output hold that output. Every
// selected workspace can have a complete or partial copy of any input, including a reused one.
function inventory(sql: SqlClient.SqlClient, owner: string, scope: Statement.Fragment) {
  return sql`
    WITH runs AS MATERIALIZED (
      SELECT id,project_id AS project,state_json AS data,state_json->>'workerId' AS coordinator,
        state_json->>'rootPath' AS root,state_json->>'$.run.config.scenarioPath' AS scenario
      FROM autoresearch_runs
      WHERE owner_user_id=${owner} AND ${scope}
        AND project_id=state_json->>'$.run.config.projectId' AND id=state_json->>'$.run.id'
        AND state_json->>'$.run.config.mode'='measure'
        AND (json_type(state_json,'$.run.config.fleet')='object' OR state_json->>'$.run.config.scenarioPath' IS NOT NULL)
    ), targets(id,worker,root) AS MATERIALIZED (
      SELECT id,coordinator,root FROM runs
      UNION
      SELECT r.id,w.value->>'workerId',w.value->>'rootPath'
      FROM runs r CROSS JOIN json_each(r.data,'$.roots') w
      UNION
      SELECT r.id,ws.worker_id,ws.root_path FROM runs r
      CROSS JOIN json_each(r.data,'$.run.infrastructure.nodes') n
      JOIN project_workspaces ws ON ws.project_id=r.project AND ws.id=n.value->>'workspaceId'
        AND ws.worker_id=n.value->>'workerId'
      WHERE n.value->>'pool'=1 AND EXISTS (
        SELECT 1 FROM worker_pool_leases l WHERE l.owner_user_id=${owner}
          AND l.project_id=r.project AND l.id=n.value->>'leaseId'
          AND l.worker_id=ws.worker_id AND l.workspace_id=ws.id AND l.state='ready'
      )
    ), files(id,producer,digest,bytes) AS (
      SELECT r.id,NULL,a.value->>'digest',a.value->>'bytes' FROM runs r
      CROSS JOIN json_each(r.data,'$.run.config.fleet.inputs') a
      UNION ALL
      SELECT r.id,coalesce(t.trial_json->>'workerId',r.coordinator),a.value->>'digest',a.value->>'bytes'
      FROM runs r CROSS JOIN autoresearch_trials t ON t.owner_user_id=${owner} AND t.run_id=r.id
      CROSS JOIN json_each(t.trial_json,'$.artifacts') a
      WHERE r.scenario IS NULL
      UNION ALL
      -- A disconnected worker can have a durable measurement awaiting collection.
      -- Its file list has not yet passed the gateway's collection checks.
      SELECT r.id,b.value->>'workerId',a.value->>'digest',a.value->>'bytes'
      FROM runs r CROSS JOIN json_each(r.data,'$.batch') b
      CROSS JOIN json_each(CASE
        WHEN NOT json_valid(b.value->>'outputs') THEN NULL
        WHEN json_array_length(b.value->>'outputs') BETWEEN 1 AND 16 THEN b.value->>'outputs'
      END) a
      WHERE b.value->>'phase'='measured' AND a.type='object'
        AND json_type(a.value,'$.bytes')='integer' AND json_type(a.value,'$.digest')='text'
        AND a.value->>'path' IN (SELECT value FROM json_each(r.data,'$.run.config.fleet.outputPaths'))
    ), resources(project,worker,root,kind,resource,bytes) AS (
      SELECT r.project,t.worker,t.root,'asset',f.digest,f.bytes
      FROM files f JOIN runs r ON r.id=f.id JOIN targets t ON t.id=r.id
      WHERE r.scenario IS NULL AND (f.producer IS NULL OR t.worker=r.coordinator OR t.worker=f.producer)
        AND octet_length(f.digest)=64 AND f.digest NOT GLOB '*[^0-9a-f]*'
        AND typeof(f.bytes)='integer' AND f.bytes BETWEEN 0 AND 17179869184
      UNION ALL
      SELECT project,coordinator,root,'scenario',(data->>'requestId')||':'||(data->>'$.run.config.scenarioDigest'),0
      FROM runs WHERE scenario IS NOT NULL AND (data->>'sent'=1 OR data->>'launching'=1)
    )`;
}

export function enqueueResearchCleanup(owner: string, project: string, id: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const scope = sql`project_id=${project} AND id=${id}`;

    yield* sql`${inventory(sql, owner, scope)}
      INSERT INTO autoresearch_cleanup(owner_user_id,project_id,worker_id,root_path,kind,resource,bytes)
      SELECT ${owner},r.project,w.id,r.root,r.kind,r.resource,r.bytes FROM resources r
      JOIN workers w ON w.owner_user_id=${owner} AND w.id=r.worker
      WHERE w.revoked_at IS NULL
      ON CONFLICT(owner_user_id,project_id,worker_id,kind,resource) DO NOTHING`;
  });
}

export function pendingResearchCleanup(owner: string, workers: readonly string[], cursor: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    if (!isSqlite(sql)) return [];

    return yield* sql<CleanupRow>`
      SELECT CAST(q.rowid AS TEXT) AS cursor,q.project_id AS project,q.worker_id AS worker,
        q.kind,q.resource,q.bytes,q.root_path AS root
      FROM autoresearch_cleanup q JOIN workers w ON w.id=q.worker_id AND w.owner_user_id=q.owner_user_id
      WHERE q.owner_user_id=${owner} AND q.worker_id IN (${uuidSet(sql, workers)})
        AND q.rowid>CAST(${cursor} AS INTEGER) AND w.revoked_at IS NULL AND w.archived_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM projects p WHERE p.id=q.project_id AND p.owner_user_id<>q.owner_user_id)
      ORDER BY q.rowid LIMIT ${cleanupPageSize}`;
  });
}

// A remaining run can become the sole owner while the worker is offline. Drop the
// shared entries under the same writer lock as deletion. That run queues them again on deletion.
export function unreferencedResearchFiles(owner: string, rows: readonly CleanupRow[]) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const projects = [...new Set(rows.map((r) => r.project))];
    const scope = sql`project_id IN (${uuidSet(sql, projects)})`;
    const cursors = rows.map((r) => r.cursor);

    const shared = yield* sql<{ cursor: string }>`${inventory(sql, owner, scope)}
      DELETE FROM autoresearch_cleanup AS q
      WHERE q.owner_user_id=${owner} AND q.rowid IN (${textSet(sql, cursors)})
        AND (q.project_id,q.worker_id,q.kind,q.resource) IN (
          SELECT project,worker,kind,resource FROM resources
        )
      RETURNING CAST(rowid AS TEXT) AS cursor`;

    const keep = new Set(shared.map((r) => r.cursor));

    return rows.filter((r) => !keep.has(r.cursor));
  });
}

export function finishResearchCleanup(owner: string, cursors: readonly string[]) {
  return Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql`DELETE FROM autoresearch_cleanup WHERE owner_user_id=${owner} AND rowid IN (${textSet(sql, cursors)})`,
  );
}
