import { createHash } from "node:crypto";
import { Effect } from "effect";
import { githubName } from "./discovery.ts";
import type { GitHubStore } from "./store.ts";
import type {
  ProjectPrConnectorAccess,
  ProjectPrNativeAccess,
  ProjectRepositoryWorkspace,
} from "./store-project-repositories.ts";

type Store = GitHubStore["Service"];

export interface RepositoryScope {
  workspaces: ProjectRepositoryWorkspace[];
  native?: ProjectPrNativeAccess;
  connectors: ProjectPrConnectorAccess[];
}

export function projectPrScope(store: Store, owner: string, project: string) {
  return Effect.gen(function* () {
    const workspaces = yield* store.projectRepositoryWorkspaces(owner, project);
    const grouped = Map.groupBy(workspaces, (row) => githubName(row.git_origin));
    grouped.delete("");
    const names = [...grouped.keys()].sort();
    const projects = [...new Set(names.flatMap((name) => grouped.get(name)!.map((row) => row.project_id)))];
    const native = yield* store.projectPrNativeAccess(owner, names);
    const connectors = yield* store.projectPrConnectorAccess(owner, projects);
    const byProject = Map.groupBy(connectors, (row) => row.project_id);
    const nativeByName = new Map(native.map((row) => [row.repository_name, row]));
    const repos = new Map<string, RepositoryScope>();

    for (const name of names) {
      const workspaces = grouped.get(name)!;
      const native = nativeByName.get(name);
      const grants = [...new Set(workspaces.map((row) => row.project_id))].flatMap((id) => byProject.get(id) ?? []);
      repos.set(name, {
        workspaces,
        ...(native && { native }),
        connectors: grants.filter((grant) => grant.id !== native?.connector_id),
      });
    }

    return repos;
  });
}

export function projectPrRevision(repos: ReadonlyMap<string, RepositoryScope>, includeAccountRevision = true) {
  const values = [...repos].map(([name, repo]) => [
    name,
    includeAccountRevision || !repo.native ? repo : { ...repo, native: { ...repo.native, account_revision: "" } },
  ]);

  return createHash("sha256").update(JSON.stringify(values)).digest("base64url");
}

export function projectPrSourceId(owner: string, repository: string, kind: string, access: string[]) {
  // A UUID-shaped digest lets the normal linked ID routing qualify opaque source identifiers.
  const hash = createHash("sha256")
    .update(JSON.stringify([owner, repository, kind, access]))
    .digest("hex");

  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

export const nativeProjectPrSourceId = (owner: string, row: ProjectPrNativeAccess) =>
  projectPrSourceId(owner, row.repository_name, "native", [row.repository_id, row.account_id, row.mapping_revision]);

export const connectorProjectPrSourceId = (owner: string, name: string, row: ProjectPrConnectorAccess) =>
  projectPrSourceId(owner, name, "mcp", [row.id]);
