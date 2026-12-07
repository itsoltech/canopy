import { create, type JsonValue } from "@bufbuild/protobuf";
import { connectors, moduleLists } from "@canopy/contracts";
import { Code, ConnectError } from "@connectrpc/connect";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { githubName } from "../github/discovery.ts";
import { jsonRows } from "../sql-values.ts";
import { readSuggestionSettings } from "../store/settings-row.ts";
import type { ListedIssue } from "./issue-providers/list-common.ts";
import { projectConnectorAccess } from "./project-access.ts";

interface WorkspaceRow {
  project_id: string;
  workspace_id: string;
  worker_id: string;
  project_label: string;
  workspace_label: string;
  git_origin: string;
  settings: JsonValue | null;
}

export interface IssueWorkspace {
  workspace: moduleLists.ModuleWorkspace;
  repository: string;
  githubAccountId: string;
  linearAccountId: string;
  linearProjectId: string;
}

export function issueWorkspaceScope(sql: SqlClient.SqlClient, owner: string, project: string) {
  const active = sql`p.owner_user_id=${owner} AND p.kind='project' AND p.archived_at IS NULL AND NOT p.config_deleted`;
  const selected = project ? sql`AND p.id=${project}` : sql``;

  return Effect.gen(function* () {
    if (project) {
      const owned = yield* sql`SELECT p.id FROM projects p WHERE ${active} ${selected}`;

      if (!owned.length) return yield* Effect.fail(new ConnectError("Project not found.", Code.NotFound));
    }

    const rows = yield* sql<WorkspaceRow>`
      SELECT p.id AS project_id, ws.id AS workspace_id, w.id AS worker_id, p.name AS project_label,
        ws.label AS workspace_label, ws.git_origin, s.settings->'threadSuggestions' AS settings
      FROM project_workspaces ws JOIN projects p ON p.id=ws.project_id JOIN workers w ON w.id=ws.worker_id
      LEFT JOIN project_settings s ON s.project_id=p.id
      WHERE ${active} ${selected} AND ws.archived_at IS NULL
        AND (w.owner_user_id=p.owner_user_id OR w.owner_user_id IS NULL)
        AND w.revoked_at IS NULL AND w.archived_at IS NULL ORDER BY p.id,ws.id`.pipe(
      Effect.map(jsonRows(sql, "settings")),
    );

    const grants = yield* sql<{ account_id: string; project_id: string }>`
      SELECT a.id AS account_id, p.id AS project_id FROM connector_accounts a CROSS JOIN projects p
      WHERE ${active} ${selected} AND a.owner_user_id=${owner} AND a.connector_type IN ('linear','github','atlassian')
        AND ${projectConnectorAccess(sql, owner, sql`p.id`, { id: sql`a.id`, allProjects: sql`a.all_projects` })}
      ORDER BY a.id,p.id`;

    const workspaces: IssueWorkspace[] = rows.map((row) => {
      const { linearAccountId, linearProjectId } = readSuggestionSettings(row.settings ?? {});

      return {
        workspace: create(moduleLists.ModuleWorkspaceSchema, {
          projectId: row.project_id,
          workspaceId: row.workspace_id,
          workerId: row.worker_id,
          projectLabel: row.project_label,
          workspaceLabel: row.workspace_label,
        }),
        repository: githubName(row.git_origin),
        githubAccountId: "",
        linearAccountId: linearAccountId.toLowerCase(),
        linearProjectId: linearProjectId.toLowerCase(),
      };
    });

    return { workspaces, grants };
  });
}

export function matchIssueWorkspaces(
  hit: ListedIssue,
  source: connectors.IssueListSource,
  workspaces: readonly IssueWorkspace[],
  grants: ReadonlySet<string>,
) {
  return workspaces.flatMap(({ workspace, repository, githubAccountId, linearAccountId, linearProjectId }) => {
    const allowed = source.kind === "native" ? githubAccountId === source.accountId : grants.has(workspace.projectId);

    if (!allowed) return [];

    let reason = "";

    if (source.provider === "github" && repository && hit.repository === repository) reason = "repository";

    if (
      source.provider === "linear" &&
      linearAccountId === source.accountId &&
      linearProjectId &&
      linearProjectId === hit.trackerProject?.toLowerCase()
    )
      reason = "linear_project";

    if (source.provider === "atlassian") reason = "project_grant";

    return reason
      ? [create(connectors.IssueWorkspaceMatchSchema, { workspace, sourceId: source.sourceId, reason })]
      : [];
  });
}
