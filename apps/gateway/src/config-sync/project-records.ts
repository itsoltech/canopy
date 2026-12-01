import { jsonRows } from "../sql-values.ts";
import { rowLock } from "../store/storage-sql.ts";
import { configRows } from "./record-query.ts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { configLock } from "./persistence.ts";
import { instanceIds } from "./aliases.ts";
import { mapSettingsInstances, type SettingsJson } from "./settings.ts";
import { ambiguousProjectOrigin, policyValues, projectSettingsValues } from "./project-values.ts";
import { projectWriter } from "./project-writer.ts";
import { publishAgentDefaults } from "./agent-defaults.ts";

type ProjectRow = {
  id: string;
  name: string;
  kind: string;
  color: string | null;
  image_base64: string | null;
  archived_at: Date | null;
  updated_at: Date;
  origin: string;
  config_deleted: boolean;
  has_workspace: boolean;
};

type SettingsRow = { project_id: string | null; settings: SettingsJson; updated_at: Date };

/** Local domain writes and versions commit together, with the configuration clock locked first. */
export const projectTransaction = <A, E, R>(sql: SqlClient.SqlClient, effect: Effect.Effect<A, E, R>) =>
  sql.withTransaction(
    Effect.gen(function* () {
      yield* sql`SELECT 1 FROM config_clock ORDER BY owner_user_id ${rowLock(sql)}`;
      const value = yield* effect;
      yield* recordProjects(sql);

      return value;
    }),
  );

export function recordProjects(sql: SqlClient.SqlClient) {
  return Effect.gen(function* () {
    const owners = yield* sql<{ owner_user_id: string; node_id: string }>`SELECT owner_user_id,node_id
      FROM computer_identity ORDER BY owner_user_id`;

    for (const owner of owners) yield* recordOwner(sql, owner.owner_user_id, owner.node_id);
  });
}

function recordOwner(sql: SqlClient.SqlClient, owner: string, node: string) {
  return Effect.gen(function* () {
    const clock = yield* configLock(sql, owner);

    const records = [
      ...(yield* configRows(
        sql,
        sql`config_items WHERE owner_user_id=${owner}
      AND kind IN ('project','project_settings','worktree_policy')`,
      )),
    ];

    const projects =
      yield* sql<ProjectRow>`SELECT p.id,p.name,p.kind,p.color,p.image_base64,p.archived_at,p.updated_at,p.config_deleted,
      count(w.id)>0 AS has_workspace,
      CASE WHEN count(w.id)>0 AND count(CASE WHEN w.git_origin='' THEN 1 END)=0 AND count(DISTINCT w.git_origin)=1
        THEN min(w.git_origin) ELSE '' END AS origin FROM projects p
      LEFT JOIN project_workspaces w ON w.project_id=p.id AND w.archived_at IS NULL
      WHERE p.owner_user_id=${owner} GROUP BY p.id ORDER BY p.id`;

    const settings = yield* sql<SettingsRow>`SELECT s.project_id,s.settings,s.updated_at FROM project_settings s
      JOIN projects p ON p.id=s.project_id WHERE p.owner_user_id=${owner} AND p.kind<>'scratch' AND NOT p.config_deleted`.pipe(
      Effect.map(jsonRows(sql, "settings")),
    );

    const policies = yield* sql<SettingsRow>`SELECT s.project_id,s.settings,s.updated_at FROM worktree_settings s
      LEFT JOIN projects p ON p.id=s.project_id WHERE s.owner_user_id=${owner} AND s.worker_id IS NULL
      AND (s.project_id IS NULL OR (p.owner_user_id=${owner} AND NOT p.config_deleted))`.pipe(
      Effect.map(jsonRows(sql, "settings")),
    );

    const ids = yield* instanceIds(sql, owner);
    const { recordFor, update, finish } = projectWriter(sql, owner, node, records, clock.hlc);

    for (const p of projects) {
      if (p.config_deleted) continue;
      const row = recordFor("project", p.id, p.kind === "scratch" ? "scratch" : p.id);

      // A workspace-less replica keeps the known shared origin; local workspaces are the authority when present.
      const origin = p.has_workspace ? p.origin : String(row.fields["origin"]?.value ?? "");

      const ambiguous =
        !!origin && projects.filter((other) => other.origin === origin && !other.archived_at).length > 1;

      row.identity =
        origin && !ambiguous && !ambiguousProjectOrigin(row.fields, origin, `originAmbiguous.${node}`)
          ? `origin:${origin}`
          : "";
      yield* update(
        row,
        {
          name: p.name,
          kind: p.kind,
          archived: !!p.archived_at,
          origin,
          // Resets carry an empty string with their own clock, including when consolidation
          // imports a default appearance over a previously synced override.
          ...((p.color !== null || row.fields["color"]) && { color: p.color ?? "" }),
          ...((p.image_base64 !== null || row.fields["imageBase64"]) && { imageBase64: p.image_base64 ?? "" }),
          [`originAmbiguous.${node}`]: ambiguous ? origin : null,
        },
        p.updated_at,
      );
    }

    const projectGlobal = (local: string) =>
      records.find((r) => r.kind === "project" && r.local_id === local)?.global_id ?? local;

    for (const s of settings) {
      if (!s.project_id) continue;
      const row = recordFor("project_settings", s.project_id, projectGlobal(s.project_id));
      const values = mapSettingsInstances(projectSettingsValues(s.settings), ids.toGlobal);
      yield* update(row, publishAgentDefaults(values, row.fields), s.updated_at);
    }

    for (const s of policies)
      yield* update(
        recordFor("worktree_policy", s.project_id ?? "account", s.project_id ? projectGlobal(s.project_id) : "account"),
        policyValues(s.settings),
        s.updated_at,
      );

    yield* finish();
  });
}
