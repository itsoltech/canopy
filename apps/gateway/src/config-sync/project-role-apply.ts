import { idPrefix } from "./materializer-sql.ts";
import { rowLock } from "../store/storage-sql.ts";
import { configRows } from "./record-query.ts";
import { parseRoleDocument, RoleDocumentError } from "@canopy/domain/project-agent-role-markdown";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { isRoleValue, ROLE_KIND, roleKey } from "./project-role-values.ts";
import type { ConfigRow } from "./persistence.ts";
import { NOT_SUPPORTED } from "./provider-apply.ts";
import { currentSecret } from "./secrets.ts";

export const WAITING_PROJECT = "Waiting for the shared project";

export function applyProjectRole(sql: SqlClient.SqlClient, owner: string, key: Buffer, row: ConfigRow) {
  return Effect.gen(function* () {
    const scope = roleKey(row.global_id);
    const meta = row.fields["document"]?.value;

    if (!scope) return void (row.unsupported = NOT_SUPPORTED);

    const [project] = yield* sql<{
      id: string;
    }>`SELECT p.id FROM config_items i JOIN projects p ON CAST(p.id AS text)=i.local_id
      AND p.owner_user_id=i.owner_user_id WHERE i.owner_user_id=${owner} AND i.kind='project'
      AND i.global_id=${scope.project} AND i.unsupported='' AND p.kind='project' AND NOT p.config_deleted
      ${rowLock(sql, sql`FOR NO KEY UPDATE OF p`)}`;

    if (!project) return void (row.unsupported = WAITING_PROJECT);
    row.local_id = `${project.id}:${scope.slug}`;

    if (row.schema_version !== 1 || !isRoleValue(meta)) {
      row.unsupported = NOT_SUPPORTED;
      // Preserve the record for a newer gateway and stop offering a superseded executable definition.
      yield* sql`UPDATE project_agent_roles SET markdown=NULL,frontmatter_bytes=NULL,provider_binding=NULL
        WHERE project_id=${project.id} AND slug=${scope.slug}`;

      return;
    }

    let content: Buffer | null = null;
    let prefix: number | null = null;

    if (meta.hash) {
      const secret = yield* currentSecret(sql, owner, key, row, "document");

      if (!secret) return void (row.unsupported = NOT_SUPPORTED);
      content = Buffer.from(secret.plain, "base64");

      try {
        const { role } = parseRoleDocument(content, scope.slug, "");

        if (
          role.revision !== meta.hash ||
          (role.provider.split(":")[0]?.toLowerCase() || "") !== (meta.binding?.harness ?? "")
        )
          throw new RoleDocumentError("Invalid role");
        prefix = content.length - Buffer.byteLength(role.instructions);
      } catch (error) {
        if (!(error instanceof RoleDocumentError)) throw error;
        // Keep the original bytes in the sync record for an upgrade. A superseded role cannot run.
        row.unsupported = NOT_SUPPORTED;
        content = null;
      }
    }

    yield* sql`INSERT INTO project_agent_roles(project_id,slug,revision,markdown,frontmatter_bytes,adopted_revision,provider_binding)
      VALUES(${project.id},${scope.slug},${meta.revision},${content},${prefix},${meta.adopted},${meta.binding && JSON.stringify(meta.binding)})
      ON CONFLICT(project_id,slug) DO UPDATE SET revision=excluded.revision,markdown=excluded.markdown,
        frontmatter_bytes=excluded.frontmatter_bytes,adopted_revision=excluded.adopted_revision,provider_binding=excluded.provider_binding
      WHERE (project_agent_roles.revision,project_agent_roles.markdown,project_agent_roles.adopted_revision,project_agent_roles.provider_binding)
        IS DISTINCT FROM (excluded.revision,excluded.markdown,excluded.adopted_revision,excluded.provider_binding)`;
  });
}

/** Also materialize records an older gateway kept opaque, or whose project placement changed. */
export function applyWaitingRoles(sql: SqlClient.SqlClient, owner: string, key: Buffer, startup = false) {
  return Effect.gen(function* () {
    const rows = yield* configRows(
      sql,
      sql`config_items r JOIN config_items p ON p.kind='project'
      AND p.owner_user_id=r.owner_user_id AND p.global_id=${idPrefix(sql, sql`r.global_id`)}
      WHERE r.owner_user_id=${owner} AND r.kind=${ROLE_KIND} AND r.home_node_id=''
      AND (r.unsupported=${WAITING_PROJECT} OR (${startup} AND r.unsupported<>'') OR
        ${idPrefix(sql, sql`r.local_id`)} <> p.local_id)`,
      "r",
    );

    for (const row of rows) {
      row.unsupported = "";
      yield* applyProjectRole(sql, owner, key, row);
      yield* sql`UPDATE config_items SET local_id=${row.local_id},unsupported=${row.unsupported}
        WHERE owner_user_id=${owner} AND kind=${ROLE_KIND} AND global_id=${row.global_id}`;
    }
  });
}
