import { createHash } from "node:crypto";
import { Code, ConnectError } from "@connectrpc/connect";
import { Effect, Schema } from "effect";
import { readSourcePages } from "../module-lists/source-pages.ts";
import { diagnostic, type SourceDiagnostic } from "../module-lists/diagnostics.ts";
import { githubInstallUrl, githubManageUrl } from "./catalogue.ts";
import type { GitHubPullRequests } from "./pull-requests.ts";
import { nonblockingRepositoryAccounts } from "./repository-resolution.ts";
import { githubName } from "./discovery.ts";
import { GitHubHttpFailure } from "./http-failure.ts";
import { canonicalPrUrl } from "./project-pr-query.ts";
import { graphErrors } from "./read-scope.ts";
import { pullRequestUrl } from "./repository-accounts.ts";
import type { GitHubStore } from "./store.ts";
import type {
  ProjectPrConnectorAccess,
  ProjectPrInstallation,
  ProjectPrNativeAccess,
  ProjectRepositoryWorkspace,
} from "./store-project-repositories.ts";

type Store = GitHubStore["Service"];

export interface RepositoryScope {
  workspaces: ProjectRepositoryWorkspace[];
  native?: ProjectPrNativeAccess;
  catalogueAuthorized?: true;
  connectors: ProjectPrConnectorAccess[];
}

export function projectPrScope(store: Store, owner: string, project: string, catalogueAfter?: Date) {
  return Effect.gen(function* () {
    const workspaces = yield* store.projectRepositoryWorkspaces(owner, project);
    const grouped = Map.groupBy(workspaces, (row) => githubName(row.git_origin));
    grouped.delete("");
    const names = [...grouped.keys()].sort();
    const projects = [...new Set(names.flatMap((name) => grouped.get(name)!.map((row) => row.project_id)))];
    const native = yield* store.projectPrNativeAccess(owner, names, catalogueAfter);
    const connectors = yield* store.projectPrConnectorAccess(owner, projects);
    const catalogue = catalogueAfter ? yield* store.projectPrCatalogueRepositories(owner, names, catalogueAfter) : [];
    const catalogueNames = new Set(catalogue.map((row) => row.repository_name));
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
        ...(catalogueNames.has(name) && { catalogueAuthorized: true }),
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

const catalogueTtl = 900_000;
const maxFences = 4_096;
const fenceTtl = 300_000;

export function projectPrReadScope(prs: GitHubPullRequests, owner: string, project: string) {
  return prs.accounts.run((store) =>
    store.projectPrTransaction(projectPrScope(store, owner, project, new Date(prs.accounts.http.now() - catalogueTtl))),
  );
}

function setupDiagnostic(
  name: string,
  installations: readonly ProjectPrInstallation[],
  accountState: { pat: boolean; device: boolean; unverified: boolean; refreshing: boolean },
  appUrl: string,
): SourceDiagnostic {
  const subject = name;
  const namespace = name.split("/")[0];
  const relevant = installations.filter((row) => row.repository_name === name || row.login.toLowerCase() === namespace);

  const active =
    relevant.find((row) => !row.suspended && row.repository_name === name) ?? relevant.find((row) => !row.suspended);

  const suspended = relevant.find((row) => row.suspended);

  if (active && !active.repository_name && active.repository_selection === "selected")
    return diagnostic("repository_not_selected", { subject, actionUrl: githubManageUrl(active) });

  if (!active && suspended)
    return diagnostic("installation_suspended", { subject, actionUrl: githubManageUrl(suspended) });

  if (accountState.pat) return diagnostic("account_selection_required", { subject });

  if (accountState.refreshing) return diagnostic("catalogue_refreshing", { subject });

  if (accountState.unverified) return diagnostic("catalogue_unverified", { subject });

  if (active) return diagnostic("repository_not_found_or_inaccessible", { subject });

  if (accountState.device) return diagnostic("repository_not_installed", { subject, actionUrl: appUrl });

  return diagnostic("account_disconnected", { subject, action: "connect_github" });
}

export async function prepareProjectPrScope(
  prs: GitHubPullRequests,
  read: () => Promise<Map<string, RepositoryScope>>,
  selected: string,
  budget: number,
) {
  let repos = await read();

  if (!repos.size) return { repos, diagnostics: new Map<string, SourceDiagnostic>() };

  const eligibility = await nonblockingRepositoryAccounts(prs.accounts);
  const target = selected ? [...repos.keys()].filter((name) => name === selected) : [...repos.keys()];
  const eligible = target.filter((name) => repos.get(name)?.catalogueAuthorized && !repos.get(name)?.native);

  // Cached-only resolution can pick a verified App catalogue entry, without waiting for any network.
  if (eligibility.verified.size && eligible.length) {
    await readSourcePages(eligible.slice(0, budget), (name) =>
      prs.repositories.resolveNonblocking(name).catch((cause) => {
        if (!(cause instanceof ConnectError && cause.code === Code.Aborted)) throw cause;
      }),
    );
    repos = await read();
  }

  const diagnostics = new Map(
    eligible
      .slice(budget)
      .map((name) => [name, diagnostic("source_limit", { subject: name, unit: "sources", omittedCount: 1 })]),
  );

  const unresolved = target.filter((name) => !repos.get(name)?.native && !diagnostics.has(name));

  if (!unresolved.length) return { repos, diagnostics };
  const { run, owner, http } = prs.accounts;
  const namespaces = [...new Set(unresolved.map((name) => name.split("/")[0] ?? ""))];

  const [accounts, installations] = await Promise.all([
    run((store) => store.connectedGitHubAccounts(owner)),
    run((store) => store.projectPrInstallations(owner, unresolved, namespaces)),
  ]);

  const device = accounts.filter((row) => row.auth_kind === "device");

  const accountState = {
    pat: accounts.some((row) => row.auth_kind === "pat"),
    device: device.length > 0,
    unverified: device.some((row) => !eligibility.verified.has(row.id)),
    refreshing: device.some((row) => eligibility.refreshing.has(row.id)),
  };

  const currentInstallations = installations.filter((row) => eligibility.verified.has(row.account_id));
  const appUrl = http.config.configured ? githubInstallUrl(http.config.slug) : "";

  for (const name of unresolved)
    diagnostics.set(name, setupDiagnostic(name, currentInstallations, accountState, appUrl));

  return { repos, diagnostics };
}

type ClientFence = ReturnType<GitHubPullRequests["client"]["memory"]["capture"]>;

interface ProjectPrFence {
  id: string;
  expires: number;
  scope: ClientFence;
}

/** Repository-specific denials apply to every local view using this connector source. */
export class ProjectPrConnectorEpochs {
  readonly #epochs = new Map<string, number>();
  #next = 0;
  #floor = 0;

  current(source: string) {
    return this.#epochs.get(source) ?? this.#floor;
  }

  invalidate(source: string) {
    // When bounding the map, also fence readers and cursors for the forgotten sources.
    if (this.#epochs.size >= maxFences) {
      this.#epochs.clear();
      this.#floor = ++this.#next;
    }

    this.#epochs.set(source, ++this.#next);
  }
}

export class ProjectPrFences {
  readonly #fences = new Map<string, ProjectPrFence>();

  constructor(readonly prs: GitHubPullRequests) {}

  dispose() {
    for (const fence of this.#fences.values()) fence.scope.release();
    this.#fences.clear();
  }

  capture(owner: string, access: ProjectPrNativeAccess) {
    const { account_id: account, repository_id: repositoryId, repository_name: repositoryName } = access;
    const key = JSON.stringify([owner, account, repositoryId]);
    const now = this.prs.accounts.http.now();
    const previous = this.#fences.get(key);

    if (previous?.scope.current() && previous.expires > now) {
      previous.expires = now + fenceTtl;
      this.#fences.delete(key);
      this.#fences.set(key, previous);

      return previous;
    }

    if (previous) {
      previous.scope.release();
      this.#fences.delete(key);
    }

    const next = {
      id: Bun.randomUUIDv7(),
      expires: now + fenceTtl,
      scope: this.prs.client.memory.capture(owner, account, { repositoryId, repositoryName }),
    };

    for (const [id, entry] of this.#fences) {
      if (entry.expires > now && this.#fences.size < maxFences) break;
      this.#fences.delete(id);
      entry.scope.release();
    }

    this.#fences.set(key, next);

    return next;
  }
}

const Pull = Schema.Struct({
  id: Schema.String,
  number: Schema.Int,
  url: Schema.String,
  title: Schema.String,
  state: Schema.Literals(["OPEN", "CLOSED", "MERGED"]),
  isDraft: Schema.Boolean,
  author: Schema.NullOr(Schema.Struct({ login: Schema.String })),
  updatedAt: Schema.String,
  createdAt: Schema.String,
  reviewDecision: Schema.NullOr(Schema.String),
  commits: Schema.Struct({
    nodes: Schema.Array(
      Schema.Struct({
        commit: Schema.Struct({
          statusCheckRollup: Schema.NullOr(Schema.Struct({ state: Schema.String })),
        }),
      }),
    ),
  }),
});

const Envelope = Schema.Struct({
  data: Schema.Struct({
    repository: Schema.NullOr(
      Schema.Struct({
        databaseId: Schema.Number,
        nameWithOwner: Schema.String,
        pullRequest: Schema.optional(Schema.NullOr(Pull)),
      }),
    ),
  }),
});

const fields = `id number url title state isDraft author { login } updatedAt createdAt reviewDecision
  commits(last:1) { nodes { commit { statusCheckRollup { state } } } }`;

const singleQuery = `query CanopyResolveProjectPullRequest($owner: String!, $name: String!, $number: Int!) {
  repository(owner:$owner, name:$name) { databaseId nameWithOwner pullRequest(number:$number) { ${fields} } }
  rateLimit { cost remaining resetAt }
}`;

function item(pull: typeof Pull.Type, repo: string) {
  const target = pullRequestUrl(pull.url);
  const updatedAt = new Date(pull.updatedAt);
  const createdAt = new Date(pull.createdAt);

  if (
    target.name.toLowerCase() !== repo ||
    target.number !== pull.number ||
    !pull.id ||
    !Number.isFinite(+updatedAt) ||
    !Number.isFinite(+createdAt)
  )
    throw new ConnectError("GitHub pull request identity changed.", Code.PermissionDenied);

  return {
    number: pull.number,
    url: canonicalPrUrl(repo, pull.number),
    nodeId: pull.id,
    title: pull.title.slice(0, 512),
    state: pull.state === "OPEN" && pull.isDraft ? "draft" : pull.state.toLowerCase(),
    author: (pull.author?.login ?? "").slice(0, 100),
    updatedAt,
    createdAt,
    checksState: pull.commits.nodes[0]?.commit.statusCheckRollup?.state.toLowerCase() ?? "unavailable",
    reviewDecision: pull.reviewDecision?.toLowerCase() ?? "",
  };
}

export async function verifyNativeProjectPr(
  prs: GitHubPullRequests,
  access: ProjectPrNativeAccess,
  number: number,
  signal: AbortSignal,
) {
  const repositoryName = access.repository_name;
  const [owner = "", name = ""] = repositoryName.split("/");

  const result = await prs.client.read(access.account_id, {
    key: `project-pr:${access.mapping_revision}:resolve:${number}`,
    path: "/graphql",
    query: singleQuery,
    variables: { owner, name, number },
    ttl: 30_000,
    signal,
    repoScope: { repositoryId: access.repository_id, repositoryName },
    project: async (value) => {
      if (graphErrors(value)) throw new ConnectError("GitHub pull request data is unavailable.", Code.Unavailable);
      const repository = Schema.decodeUnknownSync(Envelope)(value).data.repository;

      if (repository === null) throw new GitHubHttpFailure(404, 0);

      if (
        String(repository.databaseId) !== access.repository_id ||
        repository.nameWithOwner.toLowerCase() !== repositoryName
      )
        throw new GitHubHttpFailure(403, 0, undefined, "repository_identity_changed");

      return value;
    },
  });

  const repository = Schema.decodeUnknownSync(Envelope)(result.payload).data.repository;

  if (repository?.pullRequest?.number !== number) throw new ConnectError("Pull request not found.", Code.NotFound);

  return { ...item(repository.pullRequest, repositoryName), repositoryName: repository.nameWithOwner };
}
