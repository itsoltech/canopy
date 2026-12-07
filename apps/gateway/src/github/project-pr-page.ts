import { timestampDate, timestampFromDate } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError } from "@connectrpc/connect";
import { Schema } from "effect";
import type { GitHubPullRequests } from "./pull-requests.ts";
import type { ProjectPrNativeAccess } from "./store-project-repositories.ts";
import { graphErrors } from "./read-scope.ts";
import { githubFailure } from "./http.ts";
import { pickerPage } from "./picker-page.ts";
import { projectPrStates, type ProjectPrState } from "./project-pr-state.ts";
import { pullRequestUrl } from "./repository-accounts.ts";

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

const Page = Schema.Struct({
  nodes: Schema.Array(Pull),
  pageInfo: Schema.Struct({ hasNextPage: Schema.Boolean, endCursor: Schema.NullOr(Schema.String) }),
});

const Envelope = Schema.Struct({
  data: Schema.Struct({
    repository: Schema.NullOr(
      Schema.Struct({
        databaseId: Schema.Number,
        nameWithOwner: Schema.String,
        pulls: Schema.optional(Page),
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

const pageQuery = (
  state: ProjectPrState,
) => `query CanopyProjectPullRequests($owner: String!, $name: String!, $after: String) {
  repository(owner:$owner, name:$name) { databaseId nameWithOwner
    pulls: pullRequests(first:30, after:$after, states:${projectPrStates[state].graph}, orderBy:{field:UPDATED_AT,direction:DESC}) {
      pageInfo { hasNextPage endCursor }
      nodes { ${fields} }
    }
  }
  rateLimit { cost remaining resetAt }
}`;

export interface ProjectPrItem {
  number: number;
  url: string;
  title: string;
  state: string;
  author: string;
  updatedAt: Date;
  checksState: string;
  reviewDecision: string;
}

export interface ProjectPrPage {
  items: ProjectPrItem[];
  state: string;
  verifiedAt?: ReturnType<typeof timestampFromDate>;
  retryAt?: ReturnType<typeof timestampFromDate>;
  detail?: string;
}

export const canonicalPrUrl = (repository: string, number: number) => `https://github.com/${repository}/pull/${number}`;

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

async function nativeRead(
  prs: GitHubPullRequests,
  access: ProjectPrNativeAccess,
  signal: AbortSignal,
  selection: { state: ProjectPrState; after: string } | { number: number },
) {
  const [owner, name] = access.repository_name.split("/");

  const request =
    "number" in selection
      ? { key: `resolve:${selection.number}`, query: singleQuery, variables: { number: selection.number } }
      : {
          key: `page:${selection.state}:${selection.after}`,
          query: pageQuery(selection.state),
          variables: selection.after ? { after: selection.after } : {},
        };

  const result = await prs.client.read(access.account_id, {
    key: `project-pr:${access.repository_id}:${access.mapping_revision}:${request.key}`,
    path: "/graphql",
    query: request.query,
    variables: { owner: owner!, name: name!, ...request.variables },
    ttl: 30_000,
    signal,
    project: async (value) => {
      if (graphErrors(value)) throw new ConnectError("GitHub pull request data is unavailable.", Code.Unavailable);
      const repository = Schema.decodeUnknownSync(Envelope)(value).data.repository;

      if (
        !repository ||
        String(repository.databaseId) !== access.repository_id ||
        repository.nameWithOwner.toLowerCase() !== access.repository_name
      )
        throw new ConnectError("GitHub repository access changed.", Code.PermissionDenied);

      return value;
    },
  });

  const repository = Schema.decodeUnknownSync(Envelope)(result.payload).data.repository;

  if (!repository) throw new ConnectError("GitHub repository access changed.", Code.PermissionDenied);

  return { repository, verifiedAt: timestampFromDate(new Date(result.verified_at ?? prs.accounts.http.now())) };
}

export async function nativeProjectPrPage(
  prs: GitHubPullRequests,
  access: ProjectPrNativeAccess,
  state: ProjectPrState,
  signal: AbortSignal,
): Promise<ProjectPrPage> {
  const items: ProjectPrItem[] = [];
  const narrower = state === "open" || state === "draft";
  let after = "";
  let verifiedAt: ProjectPrPage["verifiedAt"];

  for (let index = 0; index < 2; index++) {
    try {
      const result = await nativeRead(prs, access, signal, { state, after });
      const page = result.repository.pulls;

      if (!page) throw new ConnectError("GitHub pull request data is unavailable.", Code.Unavailable);
      const nextItems = page.nodes.slice(0, 30).map((pull) => item(pull, access.repository_name));
      items.push(...(narrower ? nextItems.filter((row) => row.state === state) : nextItems));
      verifiedAt = result.verifiedAt;

      if (!page.pageInfo.hasNextPage) return { items, state: "ready", verifiedAt };

      const next = page.pageInfo.endCursor;

      if (!next || next === after || next.length > 1024) break;
      after = next;
    } catch (cause) {
      signal.throwIfAborted();

      if (!verifiedAt) {
        if (githubFailure(cause).code !== Code.Unavailable) throw cause;

        return nativeRestPage(prs, access, state, signal);
      }

      return { items, state: "partial", verifiedAt, detail: "Could only read the first page from GitHub." };
    }
  }

  return {
    items,
    state: "partial",
    ...(verifiedAt && { verifiedAt }),
    detail: "Showing the most recently updated pull requests from GitHub.",
  };
}

async function nativeRestPage(
  prs: GitHubPullRequests,
  access: ProjectPrNativeAccess,
  state: ProjectPrState,
  signal: AbortSignal,
): Promise<ProjectPrPage> {
  const result = await pickerPage(
    prs,
    {
      account: access.account_id,
      repository: access.repository_name,
      repositoryId: access.repository_id,
      branch: "",
      login: "",
      all: state === "all",
    },
    2,
    "",
    { signal, state: projectPrStates[state].rest },
  );

  const items = result.items.flatMap((row) => {
    // REST groups merged PRs under closed and drafts under open.
    if (!row.updatedAt || row.number < 1 || row.number > 2_147_483_647 || (state !== "all" && row.state !== state))
      return [];

    return [
      {
        number: row.number,
        url: canonicalPrUrl(access.repository_name, row.number),
        title: row.title.slice(0, 512),
        state: row.state,
        author: row.author.slice(0, 100),
        updatedAt: timestampDate(row.updatedAt),
        checksState: "unavailable",
        reviewDecision: "",
      },
    ];
  });

  return { items, state: "partial", detail: "GitHub check and review details are unavailable." };
}

export async function verifyNativeProjectPr(
  prs: GitHubPullRequests,
  access: ProjectPrNativeAccess,
  number: number,
  signal: AbortSignal,
) {
  const { repository } = await nativeRead(prs, access, signal, { number });

  if (!repository.pullRequest || repository.pullRequest.number !== number)
    throw new ConnectError("Pull request not found.", Code.NotFound);

  return { ...item(repository.pullRequest, access.repository_name), repositoryName: repository.nameWithOwner };
}
