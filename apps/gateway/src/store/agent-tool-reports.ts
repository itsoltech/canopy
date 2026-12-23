import type { JsonValue } from "@bufbuild/protobuf";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { jsonRows } from "../sql-values.ts";
import { ownerModule } from "./module-access.ts";
import { uuidSet, isSqlite } from "./storage-sql.ts";

export type WorkerToolScope = readonly string[] | { threadId: string };

function workerScope(sql: SqlClient.SqlClient, userId: string, scope?: WorkerToolScope) {
  if (!scope) return sql``;

  if (!("threadId" in scope)) return sql`AND w.id IN (${uuidSet(sql, scope)})`;

  // Resolve the session and its worker grant in one snapshot, including at live dispatch.
  return sql`AND ${ownerModule(sql, userId, "threads")} AND EXISTS (
    SELECT 1 FROM threads t JOIN projects p ON p.id=t.project_id AND p.owner_user_id=t.owner_user_id
    WHERE t.id=${scope.threadId} AND t.owner_user_id=w.owner_user_id AND t.worker_id=w.id AND t.runtime='worker'
      AND t.archived_at IS NULL AND t.status<>'archived' AND t.deleted_at IS NULL AND t.purged_at IS NULL
      AND t.rewind_pending_id IS NULL AND t.transfer_pending_id IS NULL AND t.moved_to IS NULL
      AND p.archived_at IS NULL AND NOT p.config_deleted)`;
}

export function workerToolReports(userId: string, initialDeviceRevision: string, scope?: WorkerToolScope) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return yield* sql<{
      id: string;
      tools: JsonValue | null;
      enabled: JsonValue | null;
      policy: JsonValue | null;
      revision: string;
      desktopGrantRevision: string;
      browserGrantRevision: string;
      supported: boolean;
      locked_grant: string | null;
      physical_input: boolean;
      epoch: string | null;
      instance: string | null;
    }>`
          SELECT w.id, w.capabilities->'agentTools' AS tools, w.capabilities->'agentToolsEnabled' AS enabled,
            COALESCE(w.capabilities->>'desktopGrantRevision', 'initial') AS "desktopGrantRevision",
            COALESCE(w.capabilities->>'browserGrantRevision', 'initial') AS "browserGrantRevision",
            (CAST(w.capabilities->'desktopPhysicalInput' AS TEXT)='true') IS TRUE AS physical_input,
            CASE WHEN w.os='darwin' AND CAST(w.capabilities->'lockedUseSupported' AS TEXT)='true'
              THEN COALESCE(w.capabilities->>'lockedUseGrant', '') END AS locked_grant,
            w.capabilities->'deviceSharing' AS policy, COALESCE(w.capabilities->>'deviceGrantRevision', ${initialDeviceRevision}) AS revision,
            (CAST(w.capabilities->'remoteDevice' AS TEXT)='true') IS TRUE AS supported, CAST(c.epoch AS TEXT) AS epoch, c.instance_id AS instance
          FROM workers w LEFT JOIN worker_connections c ON c.worker_id=w.id
          WHERE w.owner_user_id = ${userId} AND w.archived_at IS NULL AND w.revoked_at IS NULL
          ${workerScope(sql, userId, scope)}`.pipe(Effect.map(jsonRows(sql, "tools", "enabled", "policy")));
  });
}

export function saveWorkerToolReport(
  id: string,
  userId: string,
  instance: string,
  registrationEpoch: bigint,
  json: string,
) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return yield* sql`UPDATE workers SET capabilities = ${isSqlite(sql) ? sql`json_set(capabilities,'$.agentTools',json(${json}))` : sql`capabilities || jsonb_build_object('agentTools', ${json}::jsonb)`}
          WHERE id = ${id} AND owner_user_id = ${userId} AND archived_at IS NULL AND revoked_at IS NULL
          AND EXISTS (SELECT 1 FROM worker_connections WHERE worker_id=${id} AND instance_id=${instance} AND epoch=${registrationEpoch}) RETURNING id`;
  });
}
