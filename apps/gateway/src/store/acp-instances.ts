import { isSqlite, rowLock } from "./storage-sql.ts";
import type { JsonValue } from "@canopy/domain";
import { isJsonObject } from "@canopy/domain/json";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { Invalid } from "./errors.ts";

/** Assignment controls discovery. The worker's device-login policy remains in force across assignment changes. */
export function acpProviderConfig(value: JsonValue | undefined, enabled: boolean): JsonValue | undefined {
  const deviceLogin = isJsonObject(value) ? value["deviceLogin"] : undefined;

  if (!enabled && deviceLogin === undefined) return undefined;

  return { ...(enabled && { enabled: true }), ...(deviceLogin !== undefined && { deviceLogin }) };
}

/** Correlated with a workers row named w. Only its owner may install or select an ACP executable. */
export const acpAssignments = (sql: SqlClient.SqlClient) => sql`(
  SELECT ${
    isSqlite(sql)
      ? sql`json_group_object(i.id,json(CASE WHEN coalesce(a.enabled,i.all_workers) THEN 'true' ELSE 'false' END))`
      : sql`COALESCE(jsonb_object_agg(i.id,coalesce(a.enabled,i.all_workers)),'{}'::jsonb)`
  }
  FROM provider_instances i LEFT JOIN provider_instance_workers a
    ON a.harness=i.harness AND a.instance_id=i.id AND a.worker_id=w.id
  WHERE i.harness='acp' AND i.created_by=w.owner_user_id
)`;

export function requireAcpInstance(sql: SqlClient.SqlClient, owner: string, worker: string | null, profile: string) {
  return Effect.gen(function* () {
    // Serialize binding a conversation with replacement or deletion of the executable.
    const [profileRow] = yield* sql`SELECT id FROM provider_instances
      WHERE harness='acp' AND id=${profile} AND created_by=${owner} ${rowLock(sql, sql`FOR SHARE`)}`;

    const [assignment] = profileRow
      ? yield* sql<{ synced: boolean }>`SELECT c.version=c.applied_version AND c.applied_ok AS synced
      FROM workers w JOIN provider_instances i ON i.created_by=w.owner_user_id
      JOIN worker_configs c ON c.worker_id=w.id
      LEFT JOIN provider_instance_workers a ON a.worker_id=w.id AND a.harness=i.harness AND a.instance_id=i.id
      WHERE w.id=${worker} AND w.owner_user_id=${owner} AND i.harness='acp' AND i.id=${profile}
        AND ${isSqlite(sql) ? sql`json_type(w.capabilities,'$.acpAgents')='true'` : sql`w.capabilities @> '{"acpAgents":true}'::jsonb`} AND w.archived_at IS NULL AND w.revoked_at IS NULL
        AND coalesce(a.enabled,i.all_workers) AND ${isSqlite(sql) ? sql`json_type(c.config,'$.acp.enabled')='true'` : sql`c.config->'acp'->>'enabled'='true'`}
        AND coalesce(c.config->'acp'->>'deviceLogin','') NOT IN ('DEVICE_LOGIN_NONE','2')`
      : [];

    if (!assignment) return yield* Effect.fail(new Invalid("Choose an ACP agent enabled on a worker you own."));

    if (!assignment.synced) return yield* Effect.fail(new Invalid("Wait for this worker to apply the ACP command."));
  });
}
