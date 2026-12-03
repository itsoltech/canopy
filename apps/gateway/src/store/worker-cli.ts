import { isSqlite, databaseNow, uuidSet } from "./storage-sql.ts";
import { jsonRows } from "../sql-values.ts";
import type { JsonValue } from "@bufbuild/protobuf";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { queryFamily, queryRpc } from "../diagnostics/query-context.ts";
import { acpAssignments } from "./acp-instances.ts";

export interface CliCheckRow {
  id: string;
  os: string;
  arch: string;
  linux_musl: boolean;
  checked_platform: string | null;
  override_minutes: number | null;
  account_minutes: number | null;
  latest: JsonValue | null;
}

const workerQuery = <A, E, R>(effect: Effect.Effect<A, E, R>) => effect.pipe(queryFamily("workers.store"), queryRpc);

/** The owner's active workers with their CLI platform, check interval and last update check. */
export function cliCheckRows(owner: string, workerId = "") {
  return workerQuery(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      return yield* sql<CliCheckRow>`SELECT w.id, coalesce(nullif(w.capabilities->'cliTools'->>'os',''), w.os) AS os,
        coalesce(nullif(w.capabilities->'cliTools'->>'arch',''), w.arch) AS arch,
        ${isSqlite(sql) ? sql`json_type(w.capabilities,'$.cliTools.linuxMusl')='true'` : sql`w.capabilities#>>'{cliTools,linuxMusl}' IS NOT DISTINCT FROM 'true'`} AS linux_musl,
        w.capabilities->>'cliUpdatePlatform' AS checked_platform, CAST(c.config->>'cliUpdateCheckMinutes' AS INT) AS override_minutes,
        CAST(s.settings->'cliUpdates'->>'intervalMinutes' AS INT) AS account_minutes,
        w.capabilities->'cliUpdateChecks' AS latest
        FROM workers w LEFT JOIN worker_configs c ON c.worker_id = w.id
        LEFT JOIN user_settings s ON s.user_id = w.owner_user_id
        WHERE w.owner_user_id = ${owner} AND w.archived_at IS NULL AND w.revoked_at IS NULL
          AND (${workerId} = '' OR CAST(w.id AS TEXT) = ${workerId})`.pipe(
        Effect.map(jsonRows(sql, "latest")),
        Effect.map((rows) => rows.map((row) => ({ ...row, linux_musl: Boolean(row.linux_musl) }))),
      );
    }),
  );
}

/** Store the latest versions checked for a worker and the platform they were checked for. */
export function saveCliUpdateChecks(owner: string, workerId: string, json: string, platform: string) {
  return workerQuery(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE workers SET capabilities = ${isSqlite(sql) ? sql`json_set(capabilities,'$.cliUpdateChecks',json(${json}),'$.cliUpdatePlatform',${platform})` : sql`capabilities || jsonb_build_object('cliUpdateChecks', ${json}::jsonb, 'cliUpdatePlatform', ${platform}::text)`}
          WHERE id = ${workerId} AND owner_user_id = ${owner}`;
    }),
  );
}

/** Replace the worker's check interval override at the expected configuration version. */
export function setCliUpdateInterval(owner: string, workerId: string, expectedVersion: bigint, patch: string) {
  return workerQuery(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      return yield* sql`UPDATE worker_configs AS c SET config = ${isSqlite(sql) ? sql`json_patch(json_remove(c.config,'$.cliUpdateCheckMinutes'),${patch})` : sql`(c.config - 'cliUpdateCheckMinutes') || ${patch}::jsonb`},
        version = c.version + 1, updated_by = ${owner}, updated_at = ${databaseNow(sql)} FROM workers w
        WHERE c.worker_id = w.id AND w.id = ${workerId} AND w.owner_user_id = ${owner}
          AND c.version = ${expectedVersion} RETURNING worker_id`;
    }),
  );
}

/** Stored CLI reports and ACP assignments of these workers, with their running turns per target. */
export function workerCliRecords(owner: string, ids: readonly string[]) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const workers = yield* sql<{
      id: string;
      name: string;
      owner_user_id: string | null;
      cli: JsonValue | null;
      acp: Record<string, boolean>;
      version: number | bigint | null;
    }>`SELECT w.id, w.name, w.owner_user_id, w.capabilities->'cliTools' AS cli, CAST(c.version AS TEXT) AS version,
      CASE WHEN w.owner_user_id=${owner} AND ${
        isSqlite(sql)
          ? sql`json_type(w.capabilities,'$.acpAgents')='true' AND json_type(w.capabilities,'$.acpCliUpdates')='true' AND json_type(c.config,'$.acp.enabled')='true'`
          : sql`w.capabilities @> '{"acpAgents":true,"acpCliUpdates":true}'::jsonb AND c.config->'acp'->>'enabled'='true'`
      } AND coalesce(c.config->'acp'->>'deviceLogin','') NOT IN ('DEVICE_LOGIN_NONE','2')
        THEN ${acpAssignments(sql)} ELSE '{}' END AS acp
      FROM workers w LEFT JOIN worker_configs c ON c.worker_id=w.id
      WHERE w.id IN (${uuidSet(sql, ids)}) AND w.archived_at IS NULL AND w.revoked_at IS NULL`.pipe(
      Effect.map(jsonRows(sql, "cli", "acp")),
    );

    const turns = yield* sql<{ worker_id: string; target: string; n: number }>`
      SELECT t.worker_id, CASE WHEN t.provider='acp' THEN 'acp/' || t.provider_profile_id ELSE t.provider END AS target,
        CAST(count(*) AS INT) AS n FROM turns u JOIN threads t ON t.id=u.thread_id
      WHERE u.status='running' AND t.worker_id IN (${uuidSet(sql, ids)}) GROUP BY t.worker_id,2`;

    return { workers, turns };
  });
}

/** A worker's report replaces the previous one while its registration is current. */
export function saveCliToolsReport(workerId: string, registrationEpoch: number | bigint, json: string) {
  return SqlClient.SqlClient.use(
    (
      sql,
    ) => sql`UPDATE workers SET capabilities = ${isSqlite(sql) ? sql`json_set(capabilities,'$.cliTools',json(${json}))` : sql`capabilities || jsonb_build_object('cliTools', ${json}::jsonb)`}
          WHERE id = ${workerId} AND EXISTS (
            SELECT 1 FROM worker_connections WHERE worker_id = ${workerId} AND epoch = ${registrationEpoch}
          )`,
  );
}

export const ownedActiveWorkers = (owner: string) =>
  SqlClient.SqlClient.use(
    (sql) =>
      sql<{
        id: string;
      }>`SELECT id FROM workers WHERE owner_user_id = ${owner} AND archived_at IS NULL AND revoked_at IS NULL ORDER BY name`,
  );

export const auditCliInstall = (owner: string, workerId: string, details: string) =>
  SqlClient.SqlClient.use(
    (sql) => sql`INSERT INTO audit_log (id, actor_user_id, action, target_type, target_id, details)
        VALUES (${Bun.randomUUIDv7()}, ${owner}, 'worker.cli.install', 'worker', ${workerId}, ${details})`,
  );
