import { github } from "@canopy/contracts";
import { toJson, type DescMessage, type MessageShape } from "@bufbuild/protobuf";
import { requestJson, type JsonBody } from "#lib/shared/http.ts";
import { isString, listOf, num, objectOf, objectsOf, str, type JsonValue } from "#lib/shared/json.ts";
import { decode } from "#lib/shared/wire.ts";
import { trackedHome } from "#lib/features/tracked/homes.ts";
import type { TrackedPage } from "#lib/features/tracked/tracked-feed.svelte.ts";
import type { MutationApi } from "@canopy/domain/github-mutations";
import { importPullRequestDraft } from "@canopy/domain/github-lifecycle";

const post = (operation: string, body: JsonBody) => requestJson("POST", `/api/github/${operation}`, body, 125_000);

export const image = async (pullRequestId: string, contentId: string, url: string) =>
  decode(github.PullRequestImageSchema, await post("image", { pullRequestId, contentId, url }));

const mutate = async (operation: string, r: github.PullRequestMutationRequest) =>
  decode(
    github.PullRequestMutationReceiptSchema,
    await post(operation, toJson(github.PullRequestMutationRequestSchema, r)),
  );

export const markReviewed = async (request: github.MarkPullRequestReviewedRequest) =>
  decode(
    github.MarkPullRequestReviewedResponseSchema,
    await post("mark-reviewed", toJson(github.MarkPullRequestReviewedRequestSchema, request)),
  );

export const mutations: MutationApi = {
  rerunPullRequestChecks: (r) => mutate("rerun-checks", r),
  cancelPullRequestCheckRun: (r) => mutate("cancel-run", r),
  updatePullRequestDetails: (r) => mutate("update-details", r),
  requestPullRequestReviewers: (r) => mutate("request-reviewers", r),
  setPullRequestAssignees: (r) => mutate("set-assignees", r),
  setPullRequestLabels: (r) => mutate("set-labels", r),
  createPullRequest: (r) => mutate("create-pr", r),
  setPullRequestDraft: (r) => mutate("set-draft", r),
  mergePullRequest: (r) => mutate("merge", r),
  setPullRequestQueue: (r) => mutate("queue", r),
  setPullRequestAutoMerge: (r) => mutate("auto-merge", r),
  updatePullRequestBranch: (r) => mutate("update-branch", r),
  setPullRequestOpen: (r) => mutate("set-open", r),
  preparePullRequestMutation: (r) => mutate("prepare-mutation", r),
  getPullRequestMutation: async (r) =>
    decode(
      github.PullRequestMutationReceiptSchema,
      await post("mutation", toJson(github.PullRequestMutationRequestRefSchema, r)),
    ),
  createPullRequestComment: (r) => mutate("create-comment", r),
  replyPullRequestReviewThread: (r) => mutate("reply", r),
  updatePullRequestComment: (r) => mutate("update-comment", r),
  deletePullRequestComment: (r) => mutate("delete-comment", r),
  setPullRequestFileViewed: (r) => mutate("viewed", r),
  addPullRequestReviewComment: (r) => mutate("add-review-comment", r),
  submitPullRequestReview: (r) => mutate("submit-review", r),
  discardPullRequestReview: (r) => mutate("discard-review", r),
  setPullRequestReviewThreadResolved: (r) => mutate("resolve-thread", r),
};

export const createContext = async (r: github.PullRequestCreateContextRequest) =>
  decode(
    github.PullRequestCreateContextSchema,
    await post("create-context", toJson(github.PullRequestCreateContextRequestSchema, r)),
  );

export const draftContext = async (r: github.PullRequestCreateContextRequest) =>
  decode(
    github.PullRequestContextResponseSchema,
    await post("draft-context", toJson(github.PullRequestCreateContextRequestSchema, r)),
  );

export const agentDraft = async (r: github.PullRequestCreateContextRequest) =>
  importPullRequestDraft(
    JSON.stringify(await post("agent-draft", toJson(github.PullRequestCreateContextRequestSchema, r))),
  );

export const page = async <D extends DescMessage>(
  operation: string,
  schema: D,
  request: github.PullRequestPageRequest,
): Promise<MessageShape<D>> =>
  decode(schema, await post(operation, toJson(github.PullRequestPageRequestSchema, request)));

export const context = async (request: github.PreparePullRequestContextRequest) =>
  decode(
    github.PullRequestContextResponseSchema,
    await post("context", toJson(github.PreparePullRequestContextRequestSchema, request)),
  );

export const updateAccount = async (homeId: string) =>
  decode(github.GitHubUpdateAccountResponseSchema, await post("update-account", { homeId }));

export const setUpdateAccount = async (homeId: string, accountId: string, enabled: boolean) =>
  decode(github.GitHubUpdateAccountResponseSchema, await post("set-update-account", { homeId, accountId, enabled }));

export const accounts = async (homeId: string) =>
  decode(github.GitHubAccountsResponseSchema, await post("accounts", { homeId }));

export const begin = async (homeId: string, clientRequestId: string) =>
  decode(github.GitHubDeviceAuthResponseSchema, await post("begin", { homeId, clientRequestId }));

export const status = async (attemptId: string) =>
  decode(github.GitHubDeviceAuthResponseSchema, await post("status", { attemptId }));

export const cancel = async (attemptId: string) =>
  decode(github.GitHubDeviceAuthResponseSchema, await post("cancel", { attemptId }));

export const disconnect = async (accountId: string) =>
  decode(github.GitHubAccountResponseSchema, await post("disconnect", { accountId }));

export const usePat = async (homeId: string, connectorAccountId: string) =>
  decode(github.GitHubAccountResponseSchema, await post("pat", { homeId, connectorAccountId }));

export type AgentRepository = Pick<github.GetGitHubAgentAccessRequest, "accountId" | "repositoryId" | "repositoryName">;

export const agentAccess = async (repository: AgentRepository) =>
  decode(github.GitHubAgentAccessResponseSchema, await post("agent-access", repository));

export const setAgentAccess = async (
  repository: AgentRepository,
  projectIds: readonly string[],
  botIds: readonly string[],
  allowWrites: boolean,
  expectedRevision: bigint,
) =>
  decode(
    github.GitHubAgentAccessResponseSchema,
    await post("set-agent-access", {
      ...repository,
      projectIds,
      botIds,
      allowWrites,
      expectedRevision: String(expectedRevision),
    }),
  );

export const installations = async (accountId: string, page = 0, refresh = false) =>
  decode(github.GitHubInstallationsResponseSchema, await post("installations", { accountId, page, refresh }));

export const repositories = async (accountId: string, installationId: string, page = 0) =>
  decode(github.GitHubRepositoriesResponseSchema, await post("repositories", { accountId, installationId, page }));

export const repositoryAccount = async (homeId: string, repositoryName: string) =>
  decode(github.GitHubRepositoryAccountResponseSchema, await post("repository-account", { homeId, repositoryName }));

export const chooseAccount = async (
  homeId: string,
  repositoryName: string,
  accountId: string,
  expectedRevision: bigint,
) =>
  decode(
    github.GitHubRepositoryAccountResponseSchema,
    await post("choose-account", { homeId, repositoryName, accountId, expectedRevision: String(expectedRevision) }),
  );

export const pullRequests = async (threadId: string, pageSize = 20, offset = 0) =>
  decode(github.ThreadPullRequestsResponseSchema, await post("pull-requests", { threadId, pageSize, offset }));

export const repositoryPullRequests = async (
  threadId: string,
  query = "",
  includeClosed = false,
  cursor = "",
  refreshAccess = false,
) =>
  decode(
    github.RepositoryPullRequestsResponseSchema,
    await post("repository-pull-requests", {
      threadId,
      query,
      includeClosed,
      cursor,
      ...(refreshAccess && { refreshAccess }),
    }),
  );

export const link = async (threadId: string, url: string, expectedRevision: bigint) =>
  decode(
    github.ThreadPullRequestsResponseSchema,
    await post("link", { threadId, url, expectedRevision: String(expectedRevision) }),
  );

export const unlink = async (threadId: string, pullRequestId: string, expectedRevision: bigint) =>
  decode(
    github.ThreadPullRequestsResponseSchema,
    await post("unlink", { threadId, pullRequestId, expectedRevision: String(expectedRevision) }),
  );

export const pullRequest = async (pullRequestId: string, refresh = false) =>
  decode(github.PullRequestSnapshotSchema, await post("pull-request", { pullRequestId, refresh }));

export const avatar = async (pullRequestId: string, url: string, accountId: string) =>
  decode(github.PullRequestAvatarSchema, await post("avatar", { pullRequestId, url, accountId }));

/** A pull request of the project list, with the gateway that listed it (`""`: this one). */
export type ProjectPullRequest = github.ProjectPullRequestRow & { homeId: string };

export type ProjectPullRequestSource = github.ProjectPullRequestSource & { homeId: string };

export type PullRequestState = "open" | "draft" | "merged" | "closed" | "all";

/** Whose pull requests: the owner's relation to them as GitHub reports it. */
export type PullRequestInvolvement = "all" | "assigned" | "review_requested" | "authored" | "any_mine";

export type PullRequestReviewStatus = "all" | "review_required" | "changes_requested" | "approved";

export type PullRequestChecksStatus = "all" | "failure" | "pending" | "success";

export interface PullRequestQuery {
  state: PullRequestState;
  query: string;
  projectId: string;
  involvement?: PullRequestInvolvement | undefined;
  reviewStatus?: PullRequestReviewStatus | undefined;
  checksStatus?: PullRequestChecksStatus | undefined;
  linkedOnly?: boolean | undefined;
  /** A repository as `owner/name`; empty lists every repository. */
  repository?: string | undefined;
}

/** What a read asks beyond the filters: a read past the gateway's cache, of these sources only (none: all). */
export interface PullRequestRefresh {
  refresh: boolean;
  sourceIds: readonly string[];
}

/** The filters the gateways of a page can apply; an older gateway applies none of them. */
export interface PullRequestCapabilities {
  involvement: boolean;
  reviewStatus: boolean;
  checksStatus: boolean;
  linkedOnly: boolean;
  repository: boolean;
  selectiveRefresh: boolean;
}

export interface ProjectPullRequestPage extends TrackedPage<ProjectPullRequest, ProjectPullRequestSource> {
  /** 2 when every gateway read applies the filters above; 1 for an older one. */
  listContractVersion: number;
  /** Every repository the list can read, whatever the repository filter: its menu does not shrink. */
  availableRepositories: readonly string[];
  capabilities: PullRequestCapabilities;
}

const NO_CAPABILITIES: PullRequestCapabilities = {
  involvement: false,
  reviewStatus: false,
  checksStatus: false,
  linkedOnly: false,
  repository: false,
  selectiveRefresh: false,
};

function capabilitiesOf(value: JsonValue | undefined): PullRequestCapabilities {
  const body = objectOf(value);
  const flag = (key: keyof PullRequestCapabilities) => body[key] === true;

  return {
    involvement: flag("involvement"),
    reviewStatus: flag("reviewStatus"),
    checksStatus: flag("checksStatus"),
    linkedOnly: flag("linkedOnly"),
    repository: flag("repository"),
    selectiveRefresh: flag("selectiveRefresh"),
  };
}

function listQuery(filters: PullRequestQuery, cursor: string, request: PullRequestRefresh): URLSearchParams {
  const query = new URLSearchParams({ state: filters.state, limit: "30" });
  const text = filters.query.trim();

  const optional: [string, string | undefined][] = [
    ["projectId", filters.projectId],
    ["query", text],
    ["involvement", filters.involvement],
    ["reviewStatus", filters.reviewStatus],
    ["checksStatus", filters.checksStatus],
    ["repository", filters.repository],
    ["cursor", cursor],
  ];

  for (const [key, value] of optional) if (value && value !== "all") query.set(key, value);

  if (filters.linkedOnly) query.set("linkedOnly", "1");

  // A refresh starts a new list: the BFF refuses it with a cursor.
  if (!cursor && request.refresh) query.set("refresh", "1");

  if (!cursor) for (const id of request.sourceIds) query.append("refreshSourceId", id);

  return query;
}

/** One page of the pull requests of the owner's projects, merged across linked computers. */
export async function projectPullRequests(
  filters: PullRequestQuery,
  cursor: string,
  signal: AbortSignal,
  request: PullRequestRefresh = { refresh: false, sourceIds: [] },
): Promise<ProjectPullRequestPage> {
  const query = listQuery(filters, cursor, request);
  const body = objectOf(await requestJson("GET", `/api/pull-requests?${query}`, undefined, 40_000, signal));
  const version = num(body["listContractVersion"]);

  return {
    items: objectsOf(body["items"]).map((item) => ({
      ...decode(github.ProjectPullRequestRowSchema, item),
      homeId: str(item["homeId"]),
    })),
    sources: objectsOf(body["sources"]).map((source) => ({
      ...decode(github.ProjectPullRequestSourceSchema, source),
      homeId: str(source["homeId"]),
    })),
    homes: objectsOf(body["homes"]).flatMap(trackedHome),
    nextCursor: str(body["nextCursor"]),
    listContractVersion: version > 0 ? version : 1,
    availableRepositories: listOf(body["availableRepositories"]).filter(isString),
    capabilities: body["capabilities"] === undefined ? NO_CAPABILITIES : capabilitiesOf(body["capabilities"]),
  };
}

/** What finds a listed pull request again: the gateway that listed it, its repository, number and source. */
export type PullRequestAddress = Pick<
  ProjectPullRequest,
  "homeId" | "repositoryName" | "repositoryKey" | "number" | "sourceId"
>;

/** The address of a row as a link (`/pull-requests/open?…`): it resolves where the row opens, in any tab. */
export function pullRequestOpenHref(row: PullRequestAddress): string {
  const query = new URLSearchParams({ repo: row.repositoryName, number: String(row.number) });

  if (row.homeId) query.set("home", row.homeId);

  if (row.repositoryKey) query.set("key", row.repositoryKey);

  if (row.sourceId) query.set("source", row.sourceId);

  return `/pull-requests/open?${query}`;
}

const REPOSITORY = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const TOKEN = /^[A-Za-z0-9_~:.=-]{1,200}$/;

/** A link's address read back; undefined when a part is missing or malformed. */
export function pullRequestOpenAddress(params: Pick<URLSearchParams, "get">): PullRequestAddress | undefined {
  const repositoryName = params.get("repo") ?? "";
  const number = Number(params.get("number"));
  const [homeId, repositoryKey, sourceId] = ["home", "key", "source"].map((name) => params.get(name) ?? "");
  const optional = [homeId, repositoryKey, sourceId].every((value) => value === "" || TOKEN.test(value ?? ""));

  if (!REPOSITORY.test(repositoryName) || !Number.isSafeInteger(number) || number < 1 || !optional) return undefined;

  return { homeId: homeId ?? "", repositoryName, repositoryKey: repositoryKey ?? "", number, sourceId: sourceId ?? "" };
}

/** Where a listed pull request opens: its Canopy record, or its GitHub page for a connector-only row. */
export async function resolveProjectPullRequest(row: PullRequestAddress, signal?: AbortSignal) {
  const { homeId, repositoryName, repositoryKey, number, sourceId } = row;

  const body = await requestJson(
    "POST",
    "/api/pull-requests/resolve",
    { homeId, repositoryName, repositoryKey, number, sourceId },
    40_000,
    signal,
  );

  return decode(github.ResolveProjectPullRequestResponseSchema, body).destination;
}
