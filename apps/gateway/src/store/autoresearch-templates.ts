import { parseResearchConfig, type ResearchTemplate } from "@canopy/domain/autoresearch";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { databaseNow } from "./storage-sql.ts";

export function researchTemplates(owner: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const rows = yield* sql<{ id: string; name: string; settings: string }>`
      SELECT id,name,config_json AS settings FROM autoresearch_templates
      WHERE owner_user_id=${owner} ORDER BY updated_at DESC,id DESC`;

    return rows.map(({ id, name, settings }) => ({ id, name, config: parseResearchConfig(settings) }));
  });
}

export function putTemplate(owner: string, template: ResearchTemplate) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const { id, name, config } = template;
    const { fleet } = config;
    const pool = fleet?.pool;

    const settings = JSON.stringify({
      ...config,
      permissionMode: undefined,
      validatedRevision: undefined,
      scenarioDigest: undefined,
      assignments: undefined,
      fleet: fleet && {
        ...fleet,
        inputs: undefined,
        pool: pool && { poolId: pool.poolId, count: pool.count, maxCostUsd: pool.maxCostUsd },
      },
    });

    const rows = yield* sql`
      INSERT INTO autoresearch_templates(owner_user_id,id,name,config_json)
      SELECT ${owner},${id},${name},${settings}
      WHERE (SELECT count(*) FROM autoresearch_templates WHERE owner_user_id=${owner} AND id<>${id})<50
      ON CONFLICT(owner_user_id,id) DO UPDATE SET name=excluded.name,config_json=excluded.config_json,updated_at=${databaseNow(sql)}
      RETURNING id`;

    return rows.length === 1;
  });
}

export function removeTemplate(owner: string, id: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`DELETE FROM autoresearch_templates WHERE owner_user_id=${owner} AND id=${id}`;
  });
}
