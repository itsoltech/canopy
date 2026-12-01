import type { ProjectAgentRoleDocumentPage, ui } from "@canopy/contracts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { configLock } from "../config-sync/persistence.ts";
import { Invalid } from "../store/errors.ts";
import { adoptDefinitionInStore } from "./definitions.ts";

type Issue = Pick<ui.ProjectAgentRoleIssue, "path" | "slug" | "message">;

export interface LegacySource {
  id: string;
  worker_id: string;
  worker_name: string;
  checkout: string;
  is_worktree: boolean;
  completed: boolean;
  cursor: string;
  issues: Issue[];
}

// A workspace can be moved or archived while its worker is offline. Read only the original placement.
function sourceScope(sql: SqlClient.SqlClient, owner: string, projectId: string) {
  return sql`FROM project_agent_role_legacy_sources s
    JOIN project_workspaces w ON w.id=s.workspace_id
    JOIN projects p ON p.id=w.project_id
    JOIN workers host ON host.id=w.worker_id
    WHERE p.id=${projectId}::uuid AND p.owner_user_id=${owner}::uuid AND p.kind='project' AND p.archived_at IS NULL AND NOT p.config_deleted
      AND w.archived_at IS NULL AND host.revoked_at IS NULL AND host.archived_at IS NULL
      AND (host.owner_user_id IS NULL OR host.owner_user_id=p.owner_user_id)
      AND ((s.worktree_id IS NULL AND w.root_path=s.checkout) OR EXISTS (
        SELECT 1 FROM worktrees t WHERE t.id=s.worktree_id AND t.workspace_id=w.id AND t.project_id=p.id
          AND t.worker_id=w.worker_id AND t.owner_user_id=p.owner_user_id AND t.path=s.checkout
          AND t.removed_at IS NULL AND t.removal_token IS NULL))`;
}

export function listLegacySources(sql: SqlClient.SqlClient, owner: string, projectId: string) {
  return sql<LegacySource>`SELECT s.id,w.worker_id,host.name AS worker_name,s.checkout,(s.worktree_id IS NOT NULL) AS is_worktree,s.completed,s.cursor,s.issues
    ${sourceScope(sql, owner, projectId)} AND (NOT s.completed OR s.issues <> '[]'::jsonb)
    ORDER BY (s.worktree_id IS NOT NULL),w.created_at,w.id,s.id`;
}

/** A concurrent retry can read the same page. Only its first commit consumes it. */
export function adoptLegacyPage(
  sql: SqlClient.SqlClient,
  owner: string,
  projectId: string,
  source: LegacySource,
  cursor: string,
  page: ProjectAgentRoleDocumentPage,
  key?: Buffer,
) {
  return sql.withTransaction(
    Effect.gen(function* () {
      if (key) yield* configLock(sql, owner);

      const active = yield* sql`SELECT s.id ${sourceScope(sql, owner, projectId)}
        AND s.id=${source.id}::uuid AND w.worker_id=${source.worker_id}::uuid AND s.cursor=${cursor} AND NOT s.completed
        FOR UPDATE OF s SKIP LOCKED`;

      if (!active.length) return false;

      const issues: Issue[] = page.issues.map(({ path, message, slug }) => ({
        path,
        slug,
        message: `${message} Import the corrected file in the project's agent roles.`,
      }));

      for (const { slug, markdown, path } of page.documents) {
        const result = yield* adoptDefinitionInStore(sql, owner, projectId, slug, markdown, key).pipe(
          Effect.catchIf(
            (error) => error instanceof Invalid,
            (error) => Effect.succeed(error),
          ),
        );

        if (result instanceof Invalid) issues.push({ path, slug, message: result.message });

        if (result === "conflict")
          issues.push({
            path,
            slug,
            message: `The project already has a different definition for “${slug}”. Import this file with a different slug to keep both roles.`,
          });
      }

      yield* sql`UPDATE project_agent_role_legacy_sources SET completed=${!page.nextCursor},cursor=${page.nextCursor},
        issues=issues || ${JSON.stringify(issues)}::jsonb WHERE id=${source.id}::uuid`;

      return true;
    }),
  );
}
