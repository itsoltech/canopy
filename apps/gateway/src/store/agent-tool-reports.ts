import type { JsonValue } from "@bufbuild/protobuf";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { jsonRows } from "../sql-values.ts";
import { uuidSet, isSqlite } from "./storage-sql.ts";

export function workerToolReports(userId: string, initialDeviceRevision: string, ids?: readonly string[]) {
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
          ${ids ? sql`AND w.id IN (${uuidSet(sql, ids)})` : sql``}`.pipe(
      Effect.map(jsonRows(sql, "tools", "enabled", "policy")),
    );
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
