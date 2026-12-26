import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { databaseNow, isSqlite } from "./storage-sql.ts";

export type ResearchRow = {
  id: string;
  projectId: string;
  status: string;
  revision: number;
  stateJson: string;
  cache: Uint8Array;
};

export function insertResearch(owner: string, row: ResearchRow) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const inserted = yield* sql`
      INSERT INTO autoresearch_runs(owner_user_id,id,project_id,status,revision,state_json,cache)
      SELECT owner_user_id,${row.id.toLowerCase()},id,${row.status},${row.revision},${row.stateJson},${row.cache}
      FROM projects WHERE owner_user_id=${owner} AND id=${row.projectId} AND archived_at IS NULL AND NOT config_deleted
      AND NOT EXISTS (SELECT 1 FROM autoresearch_deleted d WHERE d.owner_user_id=${owner} AND d.id=${row.id})
      ON CONFLICT(owner_user_id,id) DO NOTHING RETURNING id`;

    return inserted.length === 1;
  });
}

export function updateResearch(owner: string, row: ResearchRow) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const updated = yield* sql`
      UPDATE autoresearch_runs SET status=${row.status},revision=revision+1,
        state_json=${row.stateJson},cache=${row.cache},updated_at=${databaseNow(sql)}
      WHERE owner_user_id=${owner} AND id=${row.id} AND project_id=${row.projectId} AND revision=${row.revision}
      RETURNING id`;

    return updated.length === 1;
  });
}

export function getResearch(owner: string, id: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const [row] = yield* sql<ResearchRow>`
      SELECT id,project_id AS projectId,status,revision,state_json AS stateJson,cache
      FROM autoresearch_runs WHERE owner_user_id=${owner} AND id=${id}`;

    return row;
  });
}

export function listResearch(owner: string, activeOnly: boolean) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    if (!isSqlite(sql)) return [];

    return yield* sql<ResearchRow>`
      SELECT id,project_id AS projectId,status,revision,json_remove(state_json,'$.run.trials','$.run.report','$.run.scenarioSummary','$.run.queuedHypotheses','$.origin') AS stateJson,X'' AS cache
      FROM autoresearch_runs WHERE owner_user_id=${owner} ${activeOnly ? sql`AND status='running'` : sql``}
      ORDER BY updated_at DESC,id DESC ${activeOnly ? sql`` : sql`LIMIT 50`}`;
  });
}

export function researchHeader(owner: string, id: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const [row] = yield* sql<{ revision: number; stateJson: string }>`
    SELECT revision,state_json AS stateJson FROM autoresearch_runs
    WHERE owner_user_id=${owner} AND id=${id}`;

    return row;
  });
}

export function researchHistory(owner: string, before: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [time, id] = before.split("|");

    return yield* sql<{ stateJson: string; cursor: string }>`
    SELECT json_remove(state_json,'$.run.trials','$.run.report','$.run.scenarioSummary','$.run.queuedHypotheses','$.origin') AS stateJson,updated_at||'|'||id AS cursor
    FROM autoresearch_runs WHERE owner_user_id=${owner}
    ${time && id ? sql`AND (updated_at,id)<(${time},${id})` : sql``}
    ORDER BY updated_at DESC,id DESC LIMIT 51`;
  });
}
