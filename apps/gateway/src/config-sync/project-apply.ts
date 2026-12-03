import { jsonRows } from "../sql-values.ts";
import { databaseNow, isSqlite } from "../store/storage-sql.ts";
import { fromJson, toJson } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { normalizeColor } from "@canopy/domain/design/color";
import { Effect, Predicate, Result, Schema } from "effect";
import type { SqlClient } from "effect/sql";
import { equalValue, type ConfigRow } from "./persistence.ts";
import { alive } from "./provider-records.ts";
import { canonicalId, NOT_SUPPORTED, recordOf } from "./provider-apply.ts";
import { instanceIds } from "./aliases.ts";
import { mapSettingsInstances, type SettingsJson } from "./settings.ts";
import { DEFAULT_FIELDS, knownProjectOrigin, patchLeaves, POLICY_FIELDS, UUID } from "./project-values.ts";
import { receiveAgentDefaults } from "./agent-defaults.ts";
import { valuesOf } from "./provider-values.ts";
import { settingsProblem } from "../worktrees/settings.ts";
import type { SharedHost } from "./host.ts";
import { isProjectImage } from "../core/project-image.ts";

type Stored = { settings: SettingsJson };

const object = Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.MutableJson));

/** Logical deletion retains placement foreign keys and local paths for history and Restore. */
export function applyProject(sql: SqlClient.SqlClient, owner: string, row: ConfigRow) {
  return Effect.gen(function* () {
    if (row.global_id === "scratch") {
      const scratch = (yield* sql<{ id: string }>`SELECT id FROM projects
        WHERE owner_user_id=${owner} AND kind='scratch'`)[0];

      if (scratch) row.local_id = scratch.id;

      return;
    }

    if (!UUID.test(row.local_id)) return void (row.unsupported = NOT_SUPPORTED);

    const existing = (yield* sql<{ owner_user_id: string }>`SELECT owner_user_id FROM projects
      WHERE id=${row.local_id}`)[0];

    if (existing && existing.owner_user_id !== owner) return void (row.unsupported = NOT_SUPPORTED);

    if (!alive(row)) {
      yield* sql`UPDATE projects SET archived_at=COALESCE(archived_at,${databaseNow(sql)}),config_deleted=true
        WHERE owner_user_id=${owner} AND id=${row.local_id} AND kind<>'scratch'`;
      yield* cancelSchedules(sql, owner, row.local_id);

      return;
    }

    const v = valuesOf(row.fields);
    const name = v["name"];
    const color = v["color"];
    const image = v["imageBase64"];

    if (
      !Predicate.isString(name) ||
      !name.trim() ||
      name.length > 200 ||
      /[\r\n\p{Cc}]/u.test(name) ||
      v["kind"] !== "project" ||
      !Predicate.isBoolean(v["archived"]) ||
      !Predicate.isString(v["origin"]) ||
      (!!v["origin"] && !knownProjectOrigin(v["origin"])) ||
      (color !== undefined && (!Predicate.isString(color) || (color !== "" && normalizeColor(color) !== color))) ||
      (image !== undefined && (!Predicate.isString(image) || !(yield* Effect.promise(() => isProjectImage(image)))))
    )
      return void (row.unsupported = NOT_SUPPORTED);
    yield* sql`INSERT INTO projects(id,owner_user_id,name,slug,kind,archived_at,color,image_base64)
      VALUES(${row.local_id},${owner},${name},${`project-${row.local_id}`},'project',
        CASE WHEN ${v["archived"]} THEN ${databaseNow(sql)} ELSE NULL END,${color ?? null},${image ?? null})
      ON CONFLICT(id) DO UPDATE SET name=excluded.name,archived_at=excluded.archived_at,
        color=COALESCE(excluded.color,projects.color),image_base64=COALESCE(excluded.image_base64,projects.image_base64),
        config_deleted=false,updated_at=${databaseNow(sql)} WHERE projects.owner_user_id=${owner} AND projects.kind='project'`;

    if (v["archived"]) yield* cancelSchedules(sql, owner, row.local_id);
  });
}

function cancelSchedules(sql: SqlClient.SqlClient, owner: string, project: string) {
  return sql`UPDATE schedules SET status='cancelled',next_run_at=NULL,lease_owner=NULL,lease_until=NULL,version=version+1
    WHERE project_id=${project} AND project_id IN (SELECT id FROM projects WHERE owner_user_id=${owner})
      AND status IN ('active','paused')`;
}

/** Child records name their project's global identity; local_id stays the receiving project's id. */
export function applyProjectConfiguration(sql: SqlClient.SqlClient, owner: string, row: ConfigRow, host: SharedHost) {
  return Effect.gen(function* () {
    if (row.kind === "project_settings" && row.global_id === "account") return void (row.unsupported = NOT_SUPPORTED);

    const project =
      row.global_id === "account" && row.kind === "worktree_policy"
        ? undefined
        : yield* recordOf(sql, owner, "project", yield* canonicalId(sql, owner, "project", row.global_id));

    if (!project && row.global_id !== "account") return;
    const local = project?.local_id ?? "account";

    if (local !== "account" && !UUID.test(local)) return void (row.unsupported = NOT_SUPPORTED);
    row.local_id = local;

    if (
      local !== "account" &&
      !(yield* sql`SELECT 1 FROM projects WHERE id=${local}
      AND owner_user_id=${owner}`).length
    )
      return;

    if (row.kind === "project_settings") yield* applyDefaults(sql, owner, row, host);
    else yield* applyPolicy(sql, owner, row);
  });
}

function applyDefaults(sql: SqlClient.SqlClient, owner: string, row: ConfigRow, host: SharedHost) {
  return Effect.gen(function* () {
    const current = (yield* sql<Stored>`SELECT s.settings FROM project_settings s JOIN projects p ON p.id=s.project_id
      WHERE s.project_id=${row.local_id} AND p.owner_user_id=${owner}`.pipe(Effect.map(jsonRows(sql, "settings"))))[0];

    const ids = yield* instanceIds(sql, owner);
    const values = mapSettingsInstances(valuesOf(row.fields), ids.toLocal);
    const patch = alive(row) ? values : Object.fromEntries([...DEFAULT_FIELDS].map((f) => [f, null]));
    const stored = current?.settings ?? {};
    const next = patchLeaves(stored, receiveAgentDefaults(patch, stored), DEFAULT_FIELDS);

    if (current && equalValue(current.settings, next)) return;

    const parsed = yield* Effect.try(() =>
      fromJson(ui.ThreadDefaultsSchema, next["threadDefaults"] ?? {}, { ignoreUnknownFields: true }),
    ).pipe(Effect.result);

    if (Result.isFailure(parsed)) return void (row.unsupported = NOT_SUPPORTED);

    const valid = yield* Effect.tryPromise(
      () => host.validateProjectSettings?.({ ...parsed.success, workspaceId: "" }) ?? Promise.resolve(),
    ).pipe(Effect.result);

    if (Result.isFailure(valid)) return void (row.unsupported = NOT_SUPPORTED);
    yield* sql`INSERT INTO project_settings(project_id,settings,version,updated_by)
      VALUES(${row.local_id},${JSON.stringify(next)},1,${owner})
      ON CONFLICT(project_id) DO UPDATE SET settings=excluded.settings,version=project_settings.version+1,
        updated_at=${databaseNow(sql)},updated_by=excluded.updated_by`;
  });
}

function applyPolicy(sql: SqlClient.SqlClient, owner: string, row: ConfigRow) {
  return Effect.gen(function* () {
    const project = row.local_id === "account" ? null : row.local_id;

    const current = (yield* sql<Stored>`SELECT settings FROM worktree_settings WHERE owner_user_id=${owner}
      AND project_id IS NOT DISTINCT FROM ${project} AND worker_id IS NULL`.pipe(
      Effect.map(jsonRows(sql, "settings")),
    ))[0];

    const patch = alive(row) ? valuesOf(row.fields) : Object.fromEntries([...POLICY_FIELDS].map((f) => [f, null]));
    const next = patchLeaves(current?.settings ?? {}, patch, POLICY_FIELDS);

    if (current && equalValue(current.settings, next)) return;

    const parsed = yield* Effect.try(() =>
      fromJson(ui.WorktreeSettingsSchema, next, { ignoreUnknownFields: true }),
    ).pipe(Effect.result);

    if (Result.isFailure(parsed) || settingsProblem(parsed.success, () => true))
      return void (row.unsupported = NOT_SUPPORTED);
    const json = { ...next, ...object(toJson(ui.WorktreeSettingsSchema, parsed.success)) };
    yield* sql`INSERT INTO worktree_settings(owner_user_id,project_id,settings)
      VALUES(${owner},${project},${JSON.stringify(json)})
      ON CONFLICT(owner_user_id,${isSqlite(sql) ? sql`coalesce(project_id,''),coalesce(worker_id,'')` : sql`project_id,worker_id`}) DO UPDATE SET settings=excluded.settings,
        version=worktree_settings.version+1,updated_at=${databaseNow(sql)}`;
  });
}
