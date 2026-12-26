import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { databaseNow } from "./storage-sql.ts";

type PlanRow = { threadId: string; configJson: string };

// Each admitted turn pins its own draft. The first turn establishes the thread's placement.
export function researchPlan(owner: string, key: { id: string } | { threadId: string }) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const [row] = yield* sql<PlanRow & { creationFailed: number }>`
      SELECT p.thread_id AS threadId,p.config_json AS configJson,
        (t.status='failed' AND t.provider_thread_id IS NULL) AS creationFailed
      FROM autoresearch_plans p JOIN threads t ON t.id=p.thread_id AND t.owner_user_id=p.owner_user_id
      WHERE p.owner_user_id=${owner} AND ${"id" in key ? sql`p.id=${key.id}` : sql`p.thread_id=${key.threadId}`}
      ORDER BY p.created_at,p.id LIMIT 1`;

    return row;
  });
}

export function insertResearchPlan(owner: string, id: string, row: PlanRow) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const inserted = yield* sql`
      INSERT INTO autoresearch_plans(owner_user_id,id,thread_id,config_json,created_at)
      SELECT owner_user_id,${id.toLowerCase()},id,${row.configJson},${databaseNow(sql)}
      FROM threads WHERE id=${row.threadId} AND owner_user_id=${owner}
        AND archived_at IS NULL AND deleted_at IS NULL
      ON CONFLICT(owner_user_id,id) DO NOTHING RETURNING id`;

    return inserted.length === 1;
  });
}
