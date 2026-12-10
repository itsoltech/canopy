import { createHash } from "node:crypto";
import { create } from "@bufbuild/protobuf";
import { connectors } from "@canopy/contracts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { validIssueRepository, type IssueRepository } from "../github/issue-repository-identities.ts";
import { compareRepositoryAccounts } from "../github/repository-resolution.ts";
import { issueWorkspaceScope } from "./issue-workspaces.ts";

export interface IssueSource {
  source: connectors.IssueListSource;
  status: string;
  revision: string;
  login: string;
  repositories: IssueRepository[];
  selectedProjects: string[];
  grantedProjects: string[];
}

interface Account {
  id: string;
  name: string;
  provider: string;
  status: string;
  revision: string;
}

interface NativeAccount extends Account {
  auth_kind: string;
  account_type: string;
  bound: boolean;
}

export interface IssueScope {
  sources: IssueSource[];
  repositoryIds: [string, string][];
  workspaces: Effect.Success<ReturnType<typeof issueWorkspaceScope>>["workspaces"];
}

const names = (repositories: readonly string[]) => [...new Set(repositories)].filter(validIssueRepository).sort();

function byWorkspaceFirst(workspaces: ReadonlySet<string>) {
  return (a: string, b: string) => Number(workspaces.has(b)) - Number(workspaces.has(a)) || a.localeCompare(b);
}

function nativeSources(sql: SqlClient.SqlClient, owner: string) {
  return Effect.gen(function* () {
    const accounts = yield* sql<NativeAccount>`
      SELECT a.id,a.login AS name,'github' AS provider,a.status,a.auth_kind,a.account_type,CAST(a.revision AS TEXT) AS revision,
        CASE WHEN a.auth_kind='device' THEN a.catalog_verified_at IS NOT NULL ELSE EXISTS (
          SELECT 1 FROM connector_accounts c WHERE c.owner_user_id=a.owner_user_id AND c.id=a.connector_account_id
            AND c.revision=a.connector_revision AND c.status='connected' AND c.connector_type='github'
            AND c.auth_kind='headers' AND c.url='https://api.githubcopilot.com/mcp/'
        ) END AS bound
      FROM github_accounts a WHERE a.owner_user_id=${owner} AND a.host='github.com' ORDER BY a.id`;

    const repositories = yield* sql<IssueRepository & { account_id: string }>`
      SELECT r.account_id,r.repository_id AS id,lower(r.full_name) AS name
      FROM github_installation_repositories r JOIN github_installations i USING(owner_user_id,account_id,installation_id)
      JOIN github_accounts a ON a.id=r.account_id AND a.owner_user_id=r.owner_user_id
      WHERE r.owner_user_id=${owner} AND a.auth_kind='device' AND NOT i.suspended
      UNION
      SELECT m.account_id,m.repository_id AS id,lower(m.repository_name) AS name
      FROM github_repository_accounts m JOIN github_accounts a ON a.id=m.account_id AND a.owner_user_id=m.owner_user_id
      WHERE m.owner_user_id=${owner} AND a.auth_kind='pat' ORDER BY account_id,name,id`;

    const selections = yield* sql<{ account_id: string; repository_id: string; name: string }>`
      SELECT account_id,repository_id,lower(repository_name) AS name FROM github_repository_accounts
      WHERE owner_user_id=${owner} ORDER BY name,repository_id`;

    return { accounts, repositories: Map.groupBy(repositories, (row) => row.account_id), selections };
  });
}

function selectedRepositoryAccounts(
  native: Effect.Success<ReturnType<typeof nativeSources>>,
  workspaceRepos: ReadonlySet<string>,
) {
  const accountOrder = native.accounts
    .flatMap((account) =>
      account.bound && account.status === "connected" ? [{ ...account, login: account.name }] : [],
    )
    .sort(compareRepositoryAccounts);

  const known = new Map<string, string>();

  // Read the same selection as the composer without writing a default mapping during an owner read.
  for (const account of accountOrder)
    for (const repo of native.repositories.get(account.id) ?? [])
      if (workspaceRepos.has(repo.name) && !known.has(repo.name)) known.set(repo.name, account.id);

  const active = new Set(accountOrder.map((account) => account.id));

  for (const { account_id, repository_id, name } of native.selections)
    if (
      known.has(name) &&
      active.has(account_id) &&
      native.repositories.get(account_id)?.some((repo) => repo.name === name && repo.id === repository_id)
    )
      known.set(name, account_id);

  return known;
}

function view(account: Account, kind: string) {
  return create(connectors.IssueListSourceSchema, {
    sourceId: account.id,
    accountId: account.id,
    provider: account.provider,
    kind,
    label: account.name,
  });
}

/** Owner inventory before any OAuth refresh, tool discovery or GitHub API calls. */
export function ownerIssueScope(owner: string, project: string, selected: string) {
  return SqlClient.SqlClient.use((sql) => readOwnerIssueScope(sql, owner, project, selected));
}

function readOwnerIssueScope(sql: SqlClient.SqlClient, owner: string, project: string, selected: string) {
  return sql.withTransaction(
    Effect.gen(function* () {
      const { workspaces, grants } = yield* issueWorkspaceScope(sql, owner, project);
      const native = yield* nativeSources(sql, owner);

      const accounts = yield* sql<Account>`
      SELECT c.id,c.name,c.connector_type AS provider,c.status,CAST(c.revision AS TEXT) AS revision
      FROM connector_accounts c WHERE c.owner_user_id=${owner} AND c.connector_type IN ('atlassian','github','linear')
        AND NOT EXISTS (SELECT 1 FROM github_accounts a WHERE a.owner_user_id=c.owner_user_id
          AND a.connector_account_id=c.id AND a.auth_kind='pat' AND a.host='github.com')
      ORDER BY c.id`;

      const workspaceRepos = new Set(names(workspaces.map((row) => row.repository)));
      const byPriority = byWorkspaceFirst(workspaceRepos);
      const selectedAccounts = selectedRepositoryAccounts(native, workspaceRepos);

      const verified = native.accounts.flatMap((account) =>
        account.bound && account.status === "connected" ? (native.repositories.get(account.id) ?? []) : [],
      );

      const mcpRepos = (
        project ? [...workspaceRepos] : names([...workspaceRepos, ...verified.map((row) => row.name)])
      ).sort(byPriority);

      const sources: IssueSource[] = [];

      for (const account of accounts) {
        if (selected && account.id !== selected) continue;
        const grantedProjects = grants.filter((row) => row.account_id === account.id).map((row) => row.project_id);

        const selectedProjects = [
          ...new Set(
            workspaces.flatMap((row) =>
              row.linearAccountId === account.id &&
              row.linearProjectId &&
              grantedProjects.includes(row.workspace.projectId)
                ? [row.linearProjectId]
                : [],
            ),
          ),
        ].sort();

        if (
          project &&
          ((account.provider === "linear" && !selectedProjects.length) ||
            (account.provider === "atlassian" && !grantedProjects.includes(project)) ||
            (account.provider === "github" && !mcpRepos.length))
        )
          continue;

        sources.push({
          source: view(account, "mcp"),
          status: account.status,
          revision: account.revision,
          login: "",
          repositories: account.provider === "github" ? mcpRepos.map((name) => ({ name, id: "" })) : [],
          selectedProjects: project ? selectedProjects : [],
          grantedProjects,
        });
      }

      for (const account of native.accounts) {
        if (selected && account.id !== selected) continue;

        const repositories = (native.repositories.get(account.id) ?? [])
          .filter((row) => !project || workspaceRepos.has(row.name))
          .sort((a, b) => byPriority(a.name, b.name));

        if (project && !repositories.length) continue;

        sources.push({
          source: view(account, "native"),
          status:
            account.status !== "connected" || (account.auth_kind === "pat" && !account.bound)
              ? "reconnect_required"
              : account.bound
                ? "connected"
                : "partial",
          revision: account.revision,
          login: account.name,
          repositories,
          selectedProjects: [],
          grantedProjects: [],
        });
      }

      const repositoryIds: IssueScope["repositoryIds"] = sources.some((entry) => entry.source.provider === "github")
        ? [...Map.groupBy(verified, (row) => row.name)].flatMap(([name, matches]) => {
            const id = matches[0]?.id;

            return id && matches.every((row) => row.id === id) ? [[name, id]] : [];
          })
        : [];

      return {
        sources,
        workspaces: workspaces.map((workspace) => ({
          ...workspace,
          githubAccountId: selectedAccounts.get(workspace.repository) ?? "",
        })),
        repositoryIds,
      } satisfies IssueScope;
    }),
  );
}

export function issueScopeRevision(scope: IssueScope, includeRevisions = true) {
  const sources = includeRevisions ? scope.sources : scope.sources.map((row) => ({ ...row, revision: "" }));

  return createHash("sha256")
    .update(JSON.stringify([scope.workspaces, scope.repositoryIds, sources]))
    .digest("base64url");
}

const MAX_AVAILABLE_REPOSITORIES = 1_000;

/** Every GitHub repository the selected sources may read, before provider or repository selection. */
export function availableIssueRepositories(scope: IssueScope) {
  const repositories = scope.sources.flatMap(({ source, repositories }) =>
    source.provider === "github" ? repositories.map(({ name }) => name) : [],
  );

  return names(repositories).slice(0, MAX_AVAILABLE_REPOSITORIES);
}
