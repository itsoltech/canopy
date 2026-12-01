import { jsonRows } from "../sql-values.ts";
import { isSqlite, rowLock, uuidSet } from "../store/storage-sql.ts";
import { create, fromJson, toJsonString, type JsonValue } from "@bufbuild/protobuf";
import { AgentTool, DeviceSharingSchema, type DeviceSharing } from "@canopy/contracts";
import { validDeviceId } from "@canopy/domain/device-inventory";
import { Code, ConnectError } from "@connectrpc/connect";
import { Effect } from "effect";
import { SqlClient, type Statement } from "effect/sql";
import { AGENT_WORKER_ID } from "./agent-tools-validation.ts";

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

export function validDeviceSharing(sharing: DeviceSharing): DeviceSharing {
  if (sharing.projectIds.length > 256 || sharing.projectIds.some((id) => !AGENT_WORKER_ID.test(id)))
    throw new ConnectError("Choose valid projects for device sharing", Code.InvalidArgument);

  if (sharing.physicalDeviceIds.length > 128 || sharing.physicalDeviceIds.some((id) => !validDeviceId(id)))
    throw new ConnectError("Choose valid physical devices for sharing", Code.InvalidArgument);

  return create(DeviceSharingSchema, {
    projectIds: [...new Set(sharing.projectIds.map((id) => id.toLowerCase()))].sort(),
    physicalDeviceIds: [...new Set(sharing.physicalDeviceIds)].sort(),
    noProject: sharing.noProject,
    allProjects: sharing.allProjects,
  });
}

interface SharingRow {
  policy: JsonValue | null;
  revision: string;
  supported: boolean;
  epoch: string | null;
  instance: string | null;
}

interface SharingEdit {
  workerId: string;
  owner: string;
  policy: DeviceSharing;
  expected: string | undefined;
  observedPhysical(row: SharingRow): ReadonlySet<string>;
}

type Save = "changed" | "unchanged" | "missing" | "conflict" | "project" | "device" | "unsupported";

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

export function sharingChanged(result: Save): boolean {
  switch (result) {
    case "missing":
      throw new ConnectError("worker not found", Code.NotFound);
    case "conflict":
      throw new ConnectError("Device sharing changed. Refresh and reapply your selection.", Code.Aborted);
    case "project":
      throw new ConnectError("Choose active projects owned by this account", Code.InvalidArgument);
    case "device":
      throw new ConnectError(
        "Choose a physical iOS or Android device with a stable native ID currently reported by this worker",
        Code.FailedPrecondition,
      );
    case "unsupported":
      throw new ConnectError("Update this worker to share devices", Code.FailedPrecondition);
    default:
      return result === "changed";
  }
}

/** A real change of local Device access also invalidates remote leases and outstanding owner edits. */
export function saveToolEnabled(owner: string, workerId: string, tool: AgentTool, enabled: boolean) {
  const key = String(tool);
  const revision = tool === AgentTool.DEVICE ? { deviceGrantRevision: crypto.randomUUID() } : {};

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

        return "changed" as const;
      }),
    ),
  );
}
