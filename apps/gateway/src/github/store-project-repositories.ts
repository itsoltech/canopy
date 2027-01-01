import { Code, ConnectError } from "@connectrpc/connect";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { projectConnectorAccess } from "../connectors/project-access.ts";
import { textSet } from "../store/storage-sql.ts";
import { uuid } from "./records.ts";

export interface ProjectRepositoryWorkspace {
  project_id: string;
  workspace_id: string;
  worker_id: string;
  project_label: string;
  workspace_label: string;
  git_origin: string;
}

export interface ProjectPrNativeAccess {
  account_id: string;
  account_revision: string;
  mapping_revision: string;
  repository_id: string;
  repository_name: string;
  connector_id: string | null;
  viewer_login: string;
}

export interface ProjectPrConnectorAccess {
  id: string;
  label: string;
  revision: string;
  project_id: string;
}

export interface ProjectPrInstallation {
  account_id: string;
  installation_id: string;
  login: string;
  account_type: string;
  repository_selection: string;
  suspended: number;
  repository_name: string | null;
}

/** Access proof for the selected repository (m) and its connected account (a). */
export function selectedRepositoryAccess(sql: SqlClient.SqlClient, catalogueAfter?: Date) {
  return sql`(
          (a.auth_kind='device' ${catalogueAfter ? sql`AND a.catalog_verified_at>${catalogueAfter}` : sql``} AND EXISTS (
            SELECT 1 FROM github_installation_repositories r
            JOIN github_installations i USING(owner_user_id,account_id,installation_id)
            WHERE r.owner_user_id=m.owner_user_id AND r.account_id=a.id AND r.repository_id=m.repository_id
              AND lower(r.full_name)=lower(m.repository_name) AND NOT i.suspended
          )) OR (a.auth_kind='pat' AND EXISTS (
            SELECT 1 FROM connector_accounts ca WHERE ca.owner_user_id=a.owner_user_id AND ca.id=a.connector_account_id
              AND ca.revision=a.connector_revision AND ca.status='connected' AND ca.connector_type='github'
              AND ca.auth_kind='headers' AND ca.url='https://api.githubcopilot.com/mcp/'
          )))`;
}

export function projectRepositories(sql: SqlClient.SqlClient) {
  const active = (owner: string) => sql`p.owner_user_id=${owner} AND p.kind='project'
    AND p.archived_at IS NULL AND NOT p.config_deleted`;

  return {
    projectRepositoryWorkspaces: (owner: string, project: string) =>
      Effect.gen(function* () {
        if (project) {
          if (!uuid(project)) return yield* Effect.fail(projectNotFound());
          const [owned] = yield* sql`SELECT p.id FROM projects p WHERE p.id=${project} AND ${active(owner)}`;

          if (!owned) return yield* Effect.fail(projectNotFound());
        }

        return yield* sql<ProjectRepositoryWorkspace>`
          SELECT p.id AS project_id, ws.id AS workspace_id, w.id AS worker_id, p.name AS project_label,
            ws.label AS workspace_label, ws.git_origin
          FROM project_workspaces ws JOIN projects p ON p.id=ws.project_id JOIN workers w ON w.id=ws.worker_id
          WHERE ${active(owner)} AND ws.archived_at IS NULL AND ws.git_origin<>''
            AND (w.owner_user_id=p.owner_user_id OR w.owner_user_id IS NULL)
            AND w.revoked_at IS NULL AND w.archived_at IS NULL
            ${project ? sql`AND p.id=${project}` : sql``}
          ORDER BY p.id,ws.id`;
      }),
    projectPrNativeAccess: (owner: string, repositories: readonly string[], catalogueAfter?: Date) =>
      sql<ProjectPrNativeAccess>`
        SELECT a.id AS account_id, CAST(a.revision AS TEXT) AS account_revision,
          CAST(m.revision AS TEXT) AS mapping_revision, m.repository_id, lower(m.repository_name) AS repository_name,
          a.connector_account_id AS connector_id,a.login AS viewer_login
        FROM github_repository_accounts m JOIN github_accounts a ON a.owner_user_id=m.owner_user_id AND a.id=m.account_id
        WHERE m.owner_user_id=${owner} AND a.status='connected'
          AND lower(m.repository_name) IN (${textSet(sql, repositories)}) AND ${selectedRepositoryAccess(sql, catalogueAfter)}
        ORDER BY lower(m.repository_name),a.id`,
    projectPrCatalogueRepositories: (owner: string, names: readonly string[], catalogueAfter: Date) =>
      sql<{ repository_name: string }>`
        SELECT DISTINCT lower(r.full_name) AS repository_name
        FROM github_installation_repositories r
        JOIN github_installations i USING(owner_user_id,account_id,installation_id)
        JOIN github_accounts a ON a.owner_user_id=r.owner_user_id AND a.id=r.account_id
        WHERE r.owner_user_id=${owner} AND a.status='connected' AND a.auth_kind='device'
          AND a.catalog_verified_at>${catalogueAfter} AND NOT i.suspended
          AND lower(r.full_name) IN (${textSet(sql, names)})`,
    projectPrInstallations: (owner: string, names: readonly string[], namespaces: readonly string[]) =>
      sql<ProjectPrInstallation>`
        SELECT i.account_id,i.installation_id,i.login,i.account_type,i.repository_selection,i.suspended,
          lower(r.full_name) AS repository_name
        FROM github_installations i
        JOIN github_installation_repositories r USING(owner_user_id,account_id,installation_id)
        WHERE i.owner_user_id=${owner} AND lower(r.full_name) IN (${textSet(sql, names)})
        UNION ALL
        SELECT i.account_id,i.installation_id,i.login,i.account_type,i.repository_selection,i.suspended,NULL
        FROM github_installations i WHERE i.owner_user_id=${owner} AND lower(i.login) IN (${textSet(sql, namespaces)})
        ORDER BY account_id,installation_id,repository_name`,
    projectPrConnectorAccess: (owner: string, projects: readonly string[]) =>
      sql<ProjectPrConnectorAccess>`
        SELECT a.id,a.name AS label,CAST(a.revision AS TEXT) AS revision,p.id AS project_id
        FROM connector_accounts a CROSS JOIN projects p
        WHERE a.owner_user_id=${owner} AND a.connector_type='github' AND a.status='connected'
          AND CAST(p.id AS TEXT) IN (${textSet(sql, projects)})
          AND ${projectConnectorAccess(sql, owner, sql`p.id`, { id: sql`a.id`, allProjects: sql`a.all_projects` })}
        ORDER BY a.id,p.id`,
  };
}

const projectNotFound = () => new ConnectError("Project not found.", Code.NotFound);
