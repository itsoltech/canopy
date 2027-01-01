import { jsonRows } from "../sql-values.ts";
import { databaseNow, isSqlite, rowLock, uuidSet } from "./storage-sql.ts";
import { create, fromJson, toJsonString, type JsonValue } from "@bufbuild/protobuf";
import { AgentTool, DeviceSharingSchema, type DeviceSharing } from "@canopy/contracts";
import { Effect } from "effect";
import { SqlClient, type Statement } from "effect/sql";
import { queryFamily, queryRpc } from "../diagnostics/query-context.ts";

export const initialDeviceRevision = "0";
export const deviceGrantKey = String(AgentTool.DEVICE);

/** The stored capability must be a JSON boolean, scoped to this tool key. */
export function toolEnabled(sql: SqlClient.SqlClient, capabilities: Statement.Fragment, key: string) {
  return isSqlite(sql)
    ? sql`coalesce(json_type(${capabilities},${'$.agentToolsEnabled."' + key + '"'}),'false')='true'`
    : sql`COALESCE(${capabilities}->'agentToolsEnabled'->${key}::text, 'false'::jsonb)='true'::jsonb`;
}

export function readDeviceSharing(value: JsonValue | null): DeviceSharing {
  const sharing = value
    ? fromJson(DeviceSharingSchema, value, { ignoreUnknownFields: true })
    : create(DeviceSharingSchema);

  sharing.allProjects ??= false;

  return sharing;
}

/** Callers scope p to active projects of the originating account. An unscoped request may have no project row. */
export function deviceSharingProjectAccess(sql: SqlClient.SqlClient, policy: Statement.Fragment, unscoped = false) {
  if (isSqlite(sql))
    return sql`(
    ((p.kind='scratch' OR ${unscoped}) AND json_type(${policy},'$.noProject')='true')
    OR (p.kind='project' AND (json_type(${policy},'$.allProjects')='true' OR EXISTS (
      SELECT 1 FROM json_each(${policy},'$.projectIds') projects WHERE projects.type='text' AND projects.value=p.id)))
  )`;

  return sql`(
    ((p.kind='scratch' OR ${unscoped}) AND ${policy}->'noProject'='true'::jsonb)
    OR (p.kind='project' AND (${policy}->'allProjects'='true'::jsonb OR ${policy}->'projectIds' ? p.id::text))
  )`;
}

export interface SharingRow {
  policy: JsonValue | null;
  revision: string;
  supported: boolean;
  epoch: string | null;
  instance: string | null;
}

export interface SharingEdit {
  workerId: string;
  owner: string;
  policy: DeviceSharing;
  expected: string | undefined;
  observedPhysical(row: SharingRow): ReadonlySet<string>;
}

export type SharingSave = "changed" | "unchanged" | "missing" | "conflict" | "project" | "device" | "unsupported";

export function saveDeviceSharing(edit: SharingEdit) {
  return SqlClient.SqlClient.use((sql) =>
    sql.withTransaction(
      Effect.gen(function* () {
        const [row] = yield* sql<SharingRow>`SELECT
        w.capabilities->'deviceSharing' AS policy,
        COALESCE(w.capabilities->>'deviceGrantRevision', ${initialDeviceRevision}) AS revision,
        (CAST(w.capabilities->'remoteDevice' AS TEXT)='true') IS TRUE AS supported,
        CAST(c.epoch AS TEXT) AS epoch, c.instance_id AS instance
      FROM workers w LEFT JOIN worker_connections c ON c.worker_id=w.id
      WHERE w.id=${edit.workerId} AND w.owner_user_id=${edit.owner}
        AND w.archived_at IS NULL AND w.revoked_at IS NULL ${rowLock(sql, sql`FOR UPDATE OF w`)}`.pipe(
          Effect.map(jsonRows(sql, "policy")),
        );

        if (!row) return "missing" as const;

        if (edit.expected !== undefined && edit.expected !== row.revision) return "conflict" as const;

        const prior = readDeviceSharing(row.policy);

        // An older client can still update the independent scopes without clearing All projects.
        const policy = create(DeviceSharingSchema, {
          ...edit.policy,
          allProjects: edit.policy.allProjects ?? prior.allProjects,
        });

        const json = toJsonString(DeviceSharingSchema, policy);

        if (toJsonString(DeviceSharingSchema, prior) === json) return "unchanged" as const;
        const projects = policy.projectIds.filter((id) => !prior.projectIds.includes(id));
        const physical = policy.physicalDeviceIds.filter((id) => !prior.physicalDeviceIds.includes(id));

        if (
          !row.supported &&
          (projects.length ||
            physical.length ||
            (policy.noProject && !prior.noProject) ||
            (policy.allProjects && !prior.allProjects))
        )
          return "unsupported" as const;

        if (projects.length) {
          const owned = yield* sql`SELECT id FROM projects
        WHERE id IN (${uuidSet(sql, projects)}) AND owner_user_id=${edit.owner}
        AND kind='project' AND archived_at IS NULL AND NOT config_deleted ${rowLock(sql, sql`FOR SHARE`)}`;

          if (owned.length !== projects.length) return "project" as const;
        }

        if (physical.length) {
          const observed = edit.observedPhysical(row);

          if (!physical.every((id) => observed.has(id))) return "device" as const;
        }

        const revision = crypto.randomUUID();

        const capabilities = isSqlite(sql)
          ? sql`json_set(capabilities,'$.deviceSharing',json(${json}),'$.deviceGrantRevision',${revision})`
          : sql`capabilities || jsonb_build_object('deviceSharing', ${json}::jsonb, 'deviceGrantRevision', ${revision}::text)`;

        yield* sql`UPDATE workers SET capabilities=${capabilities}
       WHERE id=${edit.workerId} AND owner_user_id=${edit.owner}`;

        return "changed" as const;
      }),
    ),
  );
}

/** A real change of local Device access also invalidates remote leases and outstanding owner edits. */
export function saveToolEnabled(owner: string, workerId: string, tool: AgentTool, enabled: boolean) {
  const key = String(tool);

  const revision =
    tool === AgentTool.DEVICE
      ? { deviceGrantRevision: crypto.randomUUID() }
      : tool === AgentTool.DESKTOP
        ? { desktopGrantRevision: crypto.randomUUID(), lockedUseGrant: "", desktopPhysicalInput: false }
        : tool === AgentTool.BROWSER
          ? { browserGrantRevision: crypto.randomUUID() }
          : {};

  return SqlClient.SqlClient.use((sql) =>
    sql.withTransaction(
      Effect.gen(function* () {
        const [target] = yield* sql<{ enabled: boolean }>`SELECT
      ${toolEnabled(sql, sql`capabilities`, key)} AS enabled
      FROM workers WHERE id=${workerId} AND owner_user_id=${owner}
      AND archived_at IS NULL AND revoked_at IS NULL ${rowLock(sql)}`;

        if (!target) return "missing" as const;

        if (Boolean(target.enabled) === enabled) return "unchanged" as const;

        const capabilities = isSqlite(sql)
          ? sql`json_patch(capabilities,json(${JSON.stringify({ agentToolsEnabled: { [key]: enabled }, ...revision })}))`
          : sql`jsonb_set(capabilities, '{agentToolsEnabled}',
        COALESCE(capabilities->'agentToolsEnabled', '{}'::jsonb) || jsonb_build_object(${key}::text, ${enabled}::boolean))
        || ${JSON.stringify(revision)}::jsonb`;

        yield* sql`UPDATE workers SET capabilities=${capabilities} WHERE id=${workerId} AND owner_user_id=${owner}`;

        if (tool === AgentTool.DESKTOP)
          yield* sql`UPDATE bot_approval_rules SET revoked_at=${databaseNow(sql)}
            WHERE owner_user_id=${owner} AND kind='desktop' AND target_id=${workerId} AND revoked_at IS NULL`;

        return "changed" as const;
      }),
    ),
  );
}

export interface DeviceHostRow {
  id: string;
  name: string;
  revision: string;
  policy: JsonValue | null;
  epoch: string | null;
  instance: string | null;
}

export interface DeviceHostQuery {
  owner: string;
  instanceId: string;
  sourceWorkerId: string;
  epoch: bigint;
  projectId: string | null;
  remoteOnly: boolean;
}

/** Workers that share devices with the source worker's current registration, for this project. */
export function deviceHostRows({ owner, instanceId, sourceWorkerId, epoch, projectId, remoteOnly }: DeviceHostQuery) {
  return SqlClient.SqlClient.use((sql) =>
    sql<DeviceHostRow>`
    SELECT w.id, w.name, COALESCE(w.capabilities->>'deviceGrantRevision', ${initialDeviceRevision}) AS revision,
      w.capabilities->'deviceSharing' AS policy, CAST(dest.epoch AS TEXT) AS epoch, dest.instance_id AS instance
    FROM workers origin JOIN worker_connections src ON src.worker_id=origin.id
    JOIN workers w ON w.owner_user_id=origin.owner_user_id
    LEFT JOIN worker_connections dest ON dest.worker_id=w.id
    LEFT JOIN projects p ON p.id=${projectId} AND p.owner_user_id=origin.owner_user_id
      AND p.archived_at IS NULL AND NOT p.config_deleted
    WHERE origin.id=${sourceWorkerId} AND origin.owner_user_id=${owner}
      AND origin.archived_at IS NULL AND origin.revoked_at IS NULL AND src.epoch=${epoch} AND src.instance_id=${instanceId}
      AND (${projectId === null} OR p.id IS NOT NULL) AND w.archived_at IS NULL AND w.revoked_at IS NULL
      AND CAST(w.capabilities->'remoteDevice' AS TEXT)='true' AND ${toolEnabled(sql, sql`w.capabilities`, deviceGrantKey)}
      AND ((w.id=origin.id AND NOT ${remoteOnly}) OR (w.id<>origin.id
        AND ${deviceSharingProjectAccess(sql, sql`w.capabilities->'deviceSharing'`, projectId === null)}))
      ${remoteOnly ? sql`LIMIT 1` : sql`ORDER BY w.id`}`.pipe(Effect.map(jsonRows(sql, "policy"))),
  ).pipe(queryFamily("workers.store"), queryRpc);
}
